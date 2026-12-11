# Plan de salida a producción

Fecha: 2026-12-10 · Estado: **propuesta, sin aprobar**. Nada de este plan se ha ejecutado y ningún costo nuevo está contratado.

El procedimiento técnico paso a paso ya está en [STAGING_DEPLOYMENT.md](STAGING_DEPLOYMENT.md), sección «Salida a producción». Este documento dice qué decidir, cuánto cuesta y en qué orden.

## 0. Si es solo una demostración con una empresa (2026-12-10)

El dueño aclaró que habrá **una sola empresa, como demostración**. Para eso no hace falta montar producción: las secciones 1 a 4 quedan para cuando una empresa vaya a operar de verdad.

| | A. Lo que ya existe (recomendado) | B. Prueba de Google Cloud | C. Plan gratuito de AWS |
|---|---|---|---|
| Pago nuevo | 0 | 0 mientras dure el crédito | 0 mientras dure el crédito |
| Crédito y plazo | Sin vencimiento propio | [300 durante 90 días](https://docs.cloud.google.com/free/docs/free-cloud-features); no cobra solo | [100, y hasta 100 más, 6 meses](https://aws.amazon.com/free/); la cuenta se cierra al acabar |
| Antivirus y PDF | No (solo fotos) | Sí | Sí |
| Máquina de 4 GB | No aplica | e2-medium, ~25 a 40 al mes (fuentes de terceros que no coinciden) | c7i-flex.large, ~62 al mes más IP 3,65 y disco (precio de terceros) |
| Cuánto dura | Mientras se quiera | Los 90 días completos | ~1,5 meses con 100; ~3 con 200 |
| Trabajo previo | Horas: crear la empresa y ensayar | 1 a 3 días | 1 a 3 días |
| Requisitos | Ninguno nuevo | Cliente nuevo y tarjeta | Cliente nuevo; tarjeta sin verificar |

Entre B y C, **Google** es mejor: más crédito, máquina más barata y no cobra automáticamente. B y C exigen además un despliegue de servidor que hoy no existe: `docker-compose.yml` es de desarrollo (almacén S3 simulado que no valida credenciales, contraseñas locales y puertos abiertos) y **no debe exponerse a internet tal cual**.

Condiciones de la opción A: avisar a la empresa que es una demostración, que suba solo fotos y que no cargue datos sensibles (no hay política de privacidad publicada); comprobar antes que llega el correo de invitación.

## 1. Recomendación: producción sin costo nuevo

| Pieza | Qué se usa | Costo nuevo |
|---|---|---|
| App | Proyecto Vercel nuevo, rama `produccion` (ya se paga Pro) | 0 |
| Base de datos y archivos | Producción ocupa el lugar **pagado** de Supabase que hoy usan las pruebas; las pruebas pasan a un proyecto gratuito | 0 |
| Antivirus | Ninguno en el piloto: **solo fotos**. El conductor no podrá subir PDF | 0 |
| Correo | Resend gratuito (3.000 al mes, 100 al día) | 0 |
| Dirección | Subdominio propio, p. ej. `logistica.nciautomation.com` | 0 |

Condición sin confirmar: la organización de Supabase de pruebas sigue en el plan Pro. Con eso, producción conserva respaldo diario.

**Si no está en Pro:** producción en un proyecto gratuito (500 MB de base, 1 GB de archivos, sin respaldos automáticos, se pausa tras una semana de poca actividad). Habría que programar respaldos propios. El límite es de 2 proyectos gratuitos activos por persona y ya hay uno en otra organización.

Las fotos ya se reconstruyen en el servidor antes de publicarse (ADR-054). Hace falta un cambio pequeño: rechazar PDF con un mensaje claro y que `/api/internal/health` no marque error por un antivirus apagado a propósito.

Con la rama `produccion`, fusionar en `main` ya no publica a las empresas.

## 2. Alternativas investigadas (páginas oficiales, 2026-12-10)

| Proveedor | Qué da gratis | Veredicto |
|---|---|---|
| [AWS](https://aws.amazon.com/free/) | Cuenta nueva: hasta 200 en créditos durante 6 meses | **No.** Al terminar, la cuenta gratuita [se cierra y se pierde el acceso a los datos](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html) |
| [Oracle Cloud](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | Servidor de 2 OCPU y 12 GB, 20 GB de archivos, sin fecha de fin | La única vía gratis para tener antivirus. Puede reclamar el servidor si está ocioso 7 días; lo mantiene usted |
| [Google Cloud](https://docs.cloud.google.com/free/docs/free-cloud-features) | Cloud Run, 5 GB de archivos, una VM e2-micro; pide tarjeta | Sirve para la app, pero ya se paga Vercel y exige adaptar el despliegue |
| [Supabase gratuito](https://supabase.com/pricing) | 500 MB de base, 1 GB de archivos, 2 proyectos | Válido para pruebas; en producción faltan respaldos |
| [Neon](https://neon.com/pricing) | 1 GB de base, restauración de solo 6 horas | Alternativa de base de datos; sus términos no se leyeron |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | 10 GB de archivos al mes sin cobro de salida | Buen destino para copias de archivos; puede pedir tarjeta (sin verificar) |
| [Render](https://render.com/docs/free) | Servicio y base gratuitos | **No.** Pide no usarlo en producción y la base caduca a los 30 días |
| [Netlify](https://www.netlify.com/pricing/) | 300 créditos al mes | No aporta frente a lo que ya se paga; uso comercial sin verificar |

**Si una empresa necesita subir PDF:** antivirus en Oracle (0, con mantenimiento propio; si el servidor desaparece, los PDF quedan retenidos y lo demás sigue) o en Fly.io (~12,70 al mes: 1 GB 6,70 + 1 GB extra 6,00, [precios](https://docs.fly.io/about/pricing)).

**Pagos que continúan como hoy:** Vercel Pro (~20 al mes; sostiene 14 proyectos, no solo este) y el plan de Supabase.

**Límite de lo gratuito:** sin garantía de servicio y el proveedor puede cambiar las condiciones.

## 3. Decisiones del dueño (antes de empezar)

1. ¿Acepta el piloto solo con fotos, y que las pruebas pasen a un proyecto gratuito?
2. ¿Qué subdominio?
3. ¿Qué empresa hace el piloto, y necesita desde el primer día GPS, WhatsApp o factura DGI? Ninguno está conectado.
4. ¿Quién hace la revisión legal?
5. ¿Qué correo recibe las alertas y quién guarda la clave de cifrado de los respaldos?

## 4. Fases

Duraciones estimadas, sin compromiso.

### Fase A — Montar producción (1 a 2 días de trabajo)

| Paso | Quién |
|---|---|
| Mover las pruebas a un proyecto gratuito y crear el de producción, su bucket y sus claves (borrar el proyecto viejo requiere confirmación aparte) | Claude prepara; el dueño pega las claves secretas |
| Crear la rama `produccion` y el proyecto Vercel con secretos nuevos | Claude; el dueño pega los secretos que el conector no acepte |
| Migraciones (`pnpm db:deploy`) y `harden.sql` | Claude |
| Apuntar el subdominio (registro DNS) | El dueño |
| Rechazar PDF y ajustar el chequeo de salud | Claude |
| `pnpm prod:bootstrap` y activar MFA del administrador | El dueño escribe su contraseña; Claude no la ve |
| Pasar el proyecto Vercel actual a `APP_ENV=staging` | Claude |

### Fase B — Cerrar riesgos (1 a 3 días de trabajo, más la revisión legal)

- Respaldos: el diario de Supabase Pro guarda 7 días y **no incluye los archivos subidos** ([documentación](https://supabase.com/docs/guides/platform/backups)). Falta programar una copia cifrada de base y archivos fuera de Supabase. El script de archivos existe pero no se ha probado contra Supabase Storage.
- `OPS_ALERT_EMAIL` para que las alertas lleguen a alguien.
- Páginas de privacidad y términos con el texto que apruebe el abogado.
- Revisar el botón «Asignar/Avanzar», que a veces se queda cargando.
- Los registros de ejecución en Vercel Pro duran 1 día ([límites](https://vercel.com/docs/plans/hobby)): decidir si basta.

### Fase C — Comprobar antes de abrir

- [ ] `/api/internal/health` responde `HEALTHY`.
- [ ] Un correo real de alta y uno de recuperación de contraseña llegan.
- [ ] Subir una foto desde un teléfono queda disponible; un PDF se rechaza con un mensaje claro.
- [ ] Recorrido completo: viaje, conductor sin señal, entrega, aprobación, POD en el portal.
- [ ] Restaurar un respaldo en una base aparte.
- [ ] Sin cuentas ni empresas demo; login sin credenciales de ejemplo.

### Fase D — Piloto (1 a 2 semanas) y apertura

Una sola empresa. Pasa a la segunda cuando: ningún fallo que impida operar durante 5 días seguidos, respaldos verificados y textos legales publicados.

**Alta de cada empresa:** crearla en `/platform/tenants` (el propietario recibe un enlace), invitar al equipo, importar clientes, lugares, vehículos y equipos por CSV, agregar conductores uno a uno, cargar tarifas, marca y reglas de cumplimiento reales.

## 5. No verificado

- El plan actual y la facturación del Supabase de staging: la conexión disponible no ve su organización. La nota del 2026-11-13 decía Pro. **Confirmarlo en el panel antes de aprobar el costo.**
- El precio exacto de la máquina de Fly.io: es una suma de la tabla de precios, no una cotización.
- Las condiciones de uso comercial de Oracle (sus páginas de preguntas frecuentes no cargaron) y de Neon.
- Ningún envío de correo real ni respaldo programado en la nube.

## 6. Fuera de este plan

GPS, WhatsApp, factura electrónica DGI, cobro automático de suscripciones y ubicación en vivo (ADR-057, en borrador).
