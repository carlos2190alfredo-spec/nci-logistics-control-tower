# ADR-080: un solo menú del tenant, y búsqueda y barra móvil en el portal del cliente

Fecha: 2026-12-25. Estado: aceptada (en PR). Sin migración. No cambia ningún permiso.

## Contexto

La administración (`/t/{slug}/admin`) tenía un menú propio, distinto del operativo, y se volvía con «Volver al centro
de control». El portal del cliente no tenía barra inferior en el teléfono ni forma de buscar. `.env.example` copiado tal
cual rompía el seed y los envíos del conductor.

## Decisión

1. **Un solo menú.** El menú del tenant añade dos grupos: «Administración» (propietario y administrador) e
   «Inteligencia» (propietario, administrador y operaciones). Las pantallas de administración usan el mismo marco
   (`TenantShell`). Cada entrada ofrece los mismos roles que el `requireTenantRole` de su página; el menú no concede
   nada. `tenant-nav.test.ts` compara ambas listas y falla si se separan. La pantalla de auditoría de administración se
   llama «Auditoría» (en Configuración ya había otra «Actividad»). El menú largo se desplaza solo hasta la entrada activa.
2. **Búsqueda del portal en el servidor** (`?q=`, de 2 a 60 caracteres). `portalListFilters` construye los cuatro filtros
   con la empresa y el cliente que salen de la sesión y la membresía; los parámetros del navegador no amplían el alcance.
   Solo se busca en lo que el cliente ya ve (incidencias publicadas, documentos autorizados) y nunca en textos internos.
   Los contadores y «Avance autorizado» no se filtran.
3. **Barra inferior del portal** con enlaces a las secciones de la misma página. La paleta «Buscar» de la barra superior,
   que solo saltaba entre pantallas, se quita en el portal: allí todo es una pantalla y habría dos buscadores.
4. Quien solo consulta (`CUSTOMER_VIEWER`) deja de ver «Solicitar servicio» en el menú; el formulario ya no aparecía.
5. **`.env.example`.** `ALLOWED_ORIGINS` y `STORAGE_REGION` vacíos usan el valor por defecto (`||`). El marcador de
   `MFA_ENCRYPTION_KEY`, que impedía sembrar, pasa a ser una clave de demostración pública, registrada en
   `PUBLISHED_KEY_DIGESTS`: la app la rechaza fuera de `APP_ENV=local`.

## Alternativas descartadas

- Mantener dos menús y añadir enlaces entre ellos: sigue cambiando el contexto al cruzar de zona.
- Filtrar el portal en el navegador: obligaría a enviar todo el historial y no respeta la paginación.
- Dejar el marcador de la clave MFA y generarla al sembrar: el seed y la app usarían claves distintas.

## Consecuencias y límites

- Operaciones ve ahora en el menú cuatro pantallas de IA que ya podía abrir escribiendo la dirección.
- AUTZ-07 (matriz única de permisos) sigue pendiente de decisión del dueño.
- La búsqueda usa `ILIKE` dentro de la empresa y el cliente, sin índice nuevo.

## Adenda (2026-12-25, ensayo de la demostración)

- «Configuración» armaba su propio menú, con enlaces a anclas que ya no existen, y quedó fuera de la decisión 1. Ahora usa
  `TenantShell`. No cambian permisos: la página sigue exigiendo propietario o administrador.
- Las funciones de la empresa se muestran por nombre (`featureDisplayName`), no por clave (`module.containers`).
