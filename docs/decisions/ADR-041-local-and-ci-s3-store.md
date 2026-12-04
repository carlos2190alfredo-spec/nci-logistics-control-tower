# ADR-041 — Almacén S3 local y de CI: Adobe S3Mock en lugar de MinIO

Fecha: 2026-12-03. Estado: aplicado en la rama `feat/fase2-simplificar`; el CI de GitHub aún no lo ha corrido.

## Problema
`minio/minio:RELEASE.2025-09-07T16-13-09Z` ya no se puede descargar (Docker Hub deniega el acceso y la etiqueta no existe en quay.io; `docker manifest inspect` falla para `minio/minio` y `quay.io/minio/minio`). Desde el 2026-11-13 el job «Playwright E2E» de GitHub falla antes de arrancar (23 s) y `docker-compose.yml` no podía levantar el servicio en una máquina nueva. Además, el workflow nunca arrancaba el servidor de MinIO ni ClamAV (la app falla cerrado si no puede escanear una subida).

## Decisión
1. **Adobe S3Mock** (`adobe/s3mock:5`, digest `sha256:ab01a694…`, el mismo que se probó) para desarrollo local y CI. Es solo de pruebas: no valida firmas ni credenciales. Producción y staging siguen usando Supabase Storage / S3 real; no cambia el código de la app ni `storage.ts`.
2. Se conservan el nombre del servicio `minio`, la variable `MINIO_*` y el puerto local 9000 (el contenedor escucha en 9090). Así `pnpm local:up`, `.env.local` y los scripts no cambian. Volumen nuevo `s3mock_data`; el contenedor corre como root en local porque la imagen usa uid 1000 y el volumen nombrado es de root (sin eso devuelve 500).
3. El workflow E2E añade el servicio `clamav/clamav:1.4` con healthcheck y `CLAMAV_HOST/PORT`, espera al S3 antes de `storage:init` y crea el bucket inicial por variable.
4. Se descartaron SeaweedFS y VersityGW (existen, pero piden configuración de credenciales/backend y no aportan para un almacén de pruebas) y compilar MinIO desde fuente (mantenimiento propio).

## Verificación (local, 2026-12-03)
- Sonda con las operaciones que usa la app (CreateBucket, HeadBucket, Put, Head, Copy, Get, URL prefirmada, Delete): todas correctas.
- Con el contenedor del compose ya sobre S3Mock: E2E `service-workflow`, `csv-import`, `panama-modules` (1 intermitente conocido), `file-security`, `pwa-photo-sync` y `offline-sync`: 47 pasan, 0 fallos.
- **GitHub (2026-12-04):** con el runner fijado a `ubuntu-24.04`, el job «Playwright E2E» pasó en verde en los commits `7807c9a` y `3c6c8cf` (S3Mock y ClamAV arrancan en el runner). Queda resuelto el CI de E2E roto desde el 2026-11-13.

## Hallazgo en la primera ejecución en GitHub (2026-12-03)
Con S3Mock y ClamAV los servicios arrancan y el job llega a «Install Playwright browsers», que falla: `ubuntu-latest` ya es Ubuntu 26.04 y Playwright 1.57.0 no soporta chromium allí. Se fija el job E2E a `ubuntu-24.04`. (`ci.yml` sigue en `ubuntu-latest` y pasa; no usa navegadores.)

## Residual
- Los datos del volumen `minio_data` antiguo quedan sin uso (solo demo/E2E); se puede borrar con `docker volume rm`.
- S3Mock acepta cualquier credencial: las pruebas de autorización de almacenamiento deben seguir siendo de aplicación, no del almacén.
