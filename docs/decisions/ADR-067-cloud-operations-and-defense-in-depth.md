# ADR-067: Operación en la nube y defensa en profundidad

**Estado:** Aceptado (faltan los pasos de «Pendiente»)
**Fecha:** 2026-12-13
**Contexto:** lote 8 del plan de arreglos (INT-01, INT-08, INT-12, INT-13, DB-06 a DB-09, DB-14, CR-04, SEG-10 a SEG-12)
**Relacionados:** ADR-018 (respaldos), ADR-029 (alertas), ADR-036 (nube), ADR-043 (correos de seguimiento)

## Decisiones

1. **La base defiende lo que solo cuidaba el código** (migración `20261214000000_tenant_integrity_and_rls`): una
   cuenta en una sola ficha de conductor y un solo rol por empresa (DB-07); ninguna fila de viajes, asignaciones,
   finanzas o documentos puede apuntar a otra empresa, e importes no negativos (DB-08); RLS en todas las tablas, sin
   políticas (DB-09). Se usan disparadores y no claves foráneas compuestas porque Prisma no sabe declararlas sin
   reescribir las relaciones y las borraría en la siguiente migración. **La migración falla entera si hay datos que
   las incumplen**: antes se corre `pnpm db:precheck` (solo lectura).
2. **Cada migración que cree tablas debe activar RLS.** Una prueba de base de datos lo exige y `pnpm db:deploy` lo
   comprueba al terminar (también los privilegios de `anon`/`authenticated`).
3. **Carreras** (DB-06, DB-14): la asignación relee el estado de los recursos y el mantenimiento dentro de su
   transacción; desactivar un activo bloquea su fila antes de contar viajes; un conductor con viajes abiertos no se
   puede inactivar; borrar y volver a crear (paradas, horario, recomendaciones) va en una transacción con candado.
4. **Alertas** (INT-01): una alerta resuelta que vuelve a ocurrir avisa otra vez; reconocida o activa dentro de la
   espera, no.
5. **Correo** (INT-12): el mantenimiento diario reintenta los correos `FAILED` de los últimos 3 días, hasta 3
   intentos en total. Los de hitos de seguimiento quedan anotados como fallidos y no se reintentan si el enlace se
   revocó o venció. La actividad marca «No enviado». Sin migración (el contador va en `metadata`). Si la función se
   corta durante un envío, la fila queda «En cola» y no se repite: se prefiere no duplicar.
6. **Archivos** (CR-04, INT-13): la fila se anota antes de borrar la cuarentena; publicar un documento toma un
   candado asesor por objeto.
7. **CSP sin scripts en línea** (SEG-11): el middleware genera una clave por petición (`src/lib/security/csp.ts`).
   Consecuencia: **todas las páginas se generan por petición** (la raíz llama a `connection()`); antes `/` y la de
   «no encontrada» eran estáticas. La página de error global de Next sigue siendo estática: se vería, sin sus scripts.
   El estilo en línea se sigue permitiendo.
8. **Secretos y datos de más** (SEG-10, SEG-12): fuera de `APP_ENV=local` se rechaza la clave MFA que publicaba CI, y
   CI genera claves de una sola corrida; las firmas no se copian a la auditoría; del token de verificación de correo
   solo se guarda la huella (nada lo envía hoy).
9. **Respaldo** (INT-08, decisión del dueño): `pnpm backup:scheduled` crea, verifica, sube la copia cifrada a un
   almacén externo compatible con S3 (R2) y la relee para compararla, registra en `job_runs`, rota las copias locales y
   levanta una alerta si falla. Objetivo: pérdida máxima 24 h, recuperación en 8 h. El programa no borra nada del
   almacén (retención por regla del bucket). El mantenimiento diario avisa si el último correcto pasa de 26 h.
   `backup:fetch` y `backup:restore:*` sirven para el ensayo. **No está programado en ningún sitio.**
10. **Alertas** (decisión del dueño): correo en `OPS_ALERT_EMAIL` y un monitor externo gratuito. Se añade
    `/api/internal/health?scope=core` (solo base y archivos), porque la sonda completa hoy responde 503 por el
    antivirus. Pasos en `docs/OPERATIONS_BACKUP_AND_ALERTS.md`.
11. **Firmas ya copiadas en la auditoría** (decisión del dueño): se conservan; solo se dejan de copiar.

## Pendiente

- **Dueño:** crear el almacén y el monitor, poner `OPS_ALERT_EMAIL` y programar la tarea
  (`docs/OPERATIONS_BACKUP_AND_ALERTS.md`). Hasta entonces no hay respaldo externo ni aviso de caída.
- **Antes de fusionar, clave MFA:** la sesión principal comprobó que las claves de `.env.staging.local` no están en
  `origin/main`, y el runbook exige que la de MFA sea la de Vercel; **el valor de Vercel no se leyó**. Tras desplegar,
  probar un acceso con MFA.
- **Antes de migrar la nube:** el 2026-12-13, con autorización del dueño y en solo lectura, `pnpm db:precheck` contra
  `nci-lct-staging` dio 0 en las 20 comprobaciones (duplicados, filas cruzadas e importes negativos). La sesión
  principal había contado además 51 relaciones sin cruces. Si pasa tiempo antes de migrar, repetirlo.
- **D2 — antivirus** (costo): sigue sin decidir; este lote no lo toca.
- Volcar un respaldo sobre un proyecto nuevo es manual y no está ensayado.

## Fuera de alcance

- DB-08 en el resto de tablas con `tenant_id` sin relación (`TripEvent`, `TripLocation`, `ProofOfDelivery`,
  contactos y membresías de cliente, recibos) y los estados de recursos como texto libre.
- Envío de correo en segundo plano: sigue siendo síncrono dentro de la petición.

## Adenda 2026-12-26 — resto de DB-08 e índices de DB-10

- El mismo disparador `nci_same_tenant` cubre ahora las demás referencias entre tablas de una empresa (23 tablas más; ubicación en vivo ya lo tenía).
  La lista vive en `scripts/lib/db-integrity.ts` (`TENANT_LINKS`); `db:precheck` la comprueba y una prueba de base
  falla si aparece una columna sin disparador. Quedan fuera los recibos (`offline_command_receipts`,
  `attachment_receipts`), que anotan también intentos rechazados, y las referencias a `users`, que no son de una empresa.
- Índices por `trip_id` en eventos, ubicaciones, paradas, documentos, adjuntos, incidentes y asignaciones.
- El inicio carga completos solo los tres viajes que muestra; del resto, lo justo para contar y avisar.
- Migración `20261227000000_same_tenant_links_and_trip_indexes`: aplicar antes de desplegar no es obligatorio (el
  código no depende de ella), pero primero `pnpm db:precheck`. Crea los índices sin `CONCURRENTLY`: las tablas son pequeñas.
- Migración `20261227010000_fleet_status_known`: `CHECK` en el estado de vehículos, equipos y conductores
  (disponible o inactivo; el conductor además en viaje o fuera de servicio). `CHECK` y no enum: el código funciona igual antes y después de aplicarla.
