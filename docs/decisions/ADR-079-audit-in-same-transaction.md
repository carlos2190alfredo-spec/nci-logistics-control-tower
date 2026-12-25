# ADR-079: la auditoría se confirma en la misma transacción que el cambio

Fecha: 2026-12-24. Estado: aceptada (cierra un pendiente técnico del `BACKLOG.md`). Sin migración.

## Contexto

Casi todas las acciones que cambian datos escribían su constancia en `audit_logs` después de confirmar el cambio. Si el
proceso moría en medio, o la escritura de la constancia fallaba, el cambio quedaba sin rastro.

## Decisión

1. **Regla.** El cambio y su constancia van en la misma transacción: `audit(entrada, tx)`. Si la constancia falla, el
   cambio se revierte. Los correos, `revalidatePath` y `redirect` siguen fuera, después de confirmar.
2. **Dentro de la transacción solo se usa `tx`.** En la nube hay una conexión por función (`connection_limit=1`): una
   consulta con `getDb()` dentro de `$transaction` esperaría una conexión que no llega.
3. **Excepción: cortes que la persona hace sobre lo suyo.** Usan `auditAccessCut`: el corte se aplica y, si la
   constancia falla, queda en el registro de la app (`audit of access cut failed`). Revertirlos dejaría abierto algo que
   la persona quiso cerrar. Son: cerrar sesión, cerrar otras sesiones o todas, quitar una llave de acceso, retirar un
   consentimiento (ubicación, posición del conductor, IA externa), pausar la ubicación y quitar el código de un teléfono.
4. **Los cortes de administración sí se revierten** (desactivar un usuario, revocar una invitación o un enlace de
   seguimiento, apagar una integración o un módulo): quien lo hace ve el error y lo repite. Se prefiere que no exista
   un cambio de permisos sin autor.

## Lo que queda fuera de una transacción, y por qué

- **Intentos fallidos o rechazados** (código, huella o contraseña mal, comando manipulado, cambio de rol denegado): no
  hay cambio que revertir y la constancia debe quedar aunque todo lo demás falle.
- **Fallos de correo** (bienvenida, invitación): el correo es un efecto externo. El cambio anterior ya tiene su propia
  constancia dentro de su transacción.
- **Descargas y vistas** (PDF, CSV, evidencia): no cambian datos.
- **`demo.seed` / `demo.reset`**: solo corren con `APP_ENV=local`, en muchos pasos sin transacción común.
- **Efectos en el almacén de archivos** (subir o copiar un objeto) no se deshacen con la transacción de la base; se
  mantienen los mecanismos existentes de cuarentena y mantenimiento.

## Consecuencias

- Un fallo al escribir en `audit_logs` detiene las operaciones que cambian datos, incluido iniciar sesión. Es
  deliberado: sin constancia no hay cambio.
- `src/lib/server/audit-transaction.test.ts` (corre en CI) falla si aparece una llamada a `audit()` sin `tx` fuera de
  las listas revisadas, o un uso nuevo de `auditAccessCut`.
- `tests/db/audit-rollback.db.test.ts` (`pnpm test:db`) provoca el fallo en la base y comprueba la reversión.

## Alternativas descartadas

- Cola o tabla de pendientes de auditoría: pide migración y un proceso que la vacíe; la transacción basta.
- Envolver `audit()` en `try/catch` en todas partes: es justo lo que deja cambios sin rastro.
