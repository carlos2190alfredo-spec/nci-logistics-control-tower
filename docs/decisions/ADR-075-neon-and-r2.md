# ADR-075 — La app pasa de Supabase a Neon (Postgres) y Cloudflare R2 (archivos)

Fecha: 2026-12-23. Estado: aceptada y aplicada. Sustituye la parte de Postgres y archivos de ADR-036.

## Contexto
El dueño quiere que sus proyectos no cuesten. El proyecto Supabase de esta app estaba en una organización de pago
(alrededor de US$10 al mes) y la app no tiene clientes reales: solo tenants de demostración.

## Decisión
- Postgres en Neon Free (`nci-lct`, AWS us-east-1). La app usa `nci_app`, creado por SQL (sin superusuario ni BYPASSRLS).
- Archivos en Cloudflare R2 (`nci-lct-staging`); respaldos en otro bucket con otra clave (`nci-lct-respaldos`).
- El código no cambia: Prisma por `DATABASE_URL` y S3 con URL firmadas.

## Consecuencias
- Neon Free: 100 CU-horas al mes, 1 GB, 6 horas de restauración, sin SLA; al agotar las horas la base se suspende.
- Ningún monitor debe llamar a `/api/internal/health`: solo a `/api/internal/liveness`.
- El respaldo diario sale de una Mac del dueño (launchd) y necesita Docker.
- Vuelta atrás: promover en Vercel un despliegue anterior al 2026-12-23 (conserva sus variables) mientras Supabase exista.
