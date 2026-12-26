# ADR-083: la matriz de permisos es la única fuente (AUTZ-07)

Fecha: 2026-12-25. Estado: aceptada (en PR). Sin migración, sin variables y sin costos.

## Contexto

La matriz tenía 37 permisos, 11 sin consultar, y casi cada página, acción, API, regla de dominio y botón escribía
su propia lista de roles. Las listas no coincidían con la matriz ni entre sí, y varios botones salían a quien el
servidor iba a rechazar. El dueño aprobó unificarla el 2026-12-25 con cambios concretos.

## Decisión

1. **Un solo sitio:** `src/lib/domain/tenant-permissions.ts`, puro (lo usan servidor y componentes). Páginas y
   acciones piden `requireTenantPermission`, las APIs `getApiTenantPermission`; la máquina de estados guarda un
   permiso por transición en lugar de una lista; menú y botones preguntan `hasPermission`.
2. **Primero sin cambiar nada.** Antes de tocar el código se escribieron pruebas que anotan quién puede entrar en
   cada página, API y acción, hacer cada cambio de estado, ver cada entrada del menú y cada formulario de la tarjeta
   del viaje. La unificación las pasa sin cambiar sus valores.
3. **Sin listas nuevas:** `src/lib/server/role-lists.test.ts` falla ante una lista de roles, una guarda por roles o
   una comparación con un rol fuera de la matriz, y ante un permiso que nadie consulte. Excepciones con motivo
   escrito: la jerarquía entre usuarios, los roles asignables al invitar o crear y «solo un propietario ofrece el rol
   propietario». Comparar con `DRIVER` se permite: es el filtro «el conductor solo ve lo suyo».
4. **Botones:** asignar, aprobar o rechazar la entrega, calcular ruta, pedir recomendación, convertir o rechazar una
   solicitud y activar o ejecutar la IA salen solo a quien su acción acepta.
5. **Cambios aprobados** (solo estos):
   - El administrador puede asignar viajes (`tenant.trips.assign`) y aprobar o rechazar entregas
     (`tenant.evidence.approve`).
   - El gerente de operaciones deja de registrar la entrega en nombre del conductor (`tenant.evidence.submit`).
   - Sin cambio: el gerente de operaciones ve y sigue el feedback; despachador y seguridad no ven la lista de
     conductores; el administrador no crea viajes ni acepta solicitudes.

## Ajustes en la matriz que no cambian lo que se puede hacer

- Se quitan `tenant.roles.view` y `tenant.security.manage`: no controlaban ninguna pantalla ni acción.
- `tenant.drivers.view` y `tenant.feedback.view` pasan a decir lo que la pantalla ya hacía (propietario,
  administrador y operaciones).

## Alternativas descartadas

- Dos o tres PR apilados: la CI solo corre en PR hacia `main`. Va un PR con un commit por paso.
- Roles configurables por empresa en la base: pide migración y pantalla; nadie lo ha pedido.

## Consecuencias

- Para cambiar quién puede hacer algo se cambia una fila de la matriz y la fila correspondiente de las pruebas.
- El gerente de operaciones conserva «Entregado → Evidencia pendiente» (`tenant.evidence.markPending`): solo marca que
  falta la evidencia, no la registra.
- «El conductor solo ve lo suyo», los roles de cliente y de plataforma y la jerarquía entre usuarios siguen fuera.
- El trabajo de funciones por plan (AUTZ-06) se apoya en esta matriz: permiso dice quién, plan dirá qué se incluye.
