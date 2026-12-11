# ADR-060 — Lo que se prueba es lo que se despliega: build de producción, Next 16.5.1 y dependencias vigiladas

Fecha: 2026-12-11 · Estado: **fusionado a `main` (PR #22, `0104cd5`, 2026-12-11; E2E local contra el build: 143 pasan en UTC; CI en verde; Production READY)** · Sin migración · Sin servicios nuevos ni costos.

## Contexto
Una auditoría local sobre `main` (`ceeb149`) mostró que la E2E de CI corría contra `next dev`, no contra el build que se despliega. Contra `next build` + `next start` en UTC (como Vercel):

- Con Next 16.2.10, tras guardar algo la pantalla tardaba ~45 s en reflejarlo (medido: 44,3 s) o no lo hacía (suspender una empresa desde la consola de plataforma). La base sí se actualizaba.
- Con Next 16.5.1 el mismo mensaje aparece en 0,3 s (tres mediciones).
- La E2E completa contra el build en 16.2.10 y UTC falló en 12 archivos y dejó 29 pruebas sin ejecutar; CI, en verde, no lo veía.
- `pnpm security:audit` terminaba siempre en éxito (`|| true`) aunque hubiera avisos críticos, y los workflows no declaraban `permissions` ni fijaban las acciones.
- `next build` descargaba la fuente Archivo de Google Fonts: sin salida a internet, el build fallaba.

## Decisión
- **Next 16.5.1** (y `eslint-config-next` 16.5.1), `sharp` 0.35.6, `nodemailer` 10.6.6 (`@types/nodemailer` 8.0.2) y `zod` 4.6.7. Con sharp 0.35 la función se importa por `default` (tipos ESM) y con zod 4.6 un campo `unknown().transform` exige la clave: la coordenada ausente pasa a `.optional()` (misma regla de negocio: ausente = `null`).
- **La E2E de CI usa el build de producción** (`E2E_SERVER=start`, `TZ=UTC`, `APP_ENV=local`). Localmente: `pnpm test:e2e:prod`. `pnpm test:e2e` sigue usando `next dev` por comodidad.
- **`pnpm security:audit` falla** ante cualquier aviso HIGH o CRITICAL de `pnpm audit --prod` que no esté en `docs/dependency-audit-exceptions.json`. Cada excepción lleva motivo (por qué no es alcanzable) y fecha de vencimiento; una vencida vuelve a bloquear. La decisión es pura (`scripts/lib/audit-gate.ts`, con pruebas) y CI la ejecuta en lugar de `|| true`.
- **Workflows**: `permissions: contents: read` y acciones de terceros fijadas por SHA de commit (con la etiqueta en un comentario).
- **Fuente Archivo en el repositorio** (`src/app/fonts/`, licencia OFL al lado) con `next/font/local`: `next build` ya no sale a internet.
- Cinco pruebas con localizador ambiguo (copia oculta que React deja mientras revela la página) pasan a `:visible`/`filter({ visible: true })`; `FEEDBACK-E2E-001` ahora comprueba que el envío aparece en el historial en 10 s (regresión del repintado).

## Alternativas descartadas
- Quedarse en 16.2.10 y esperar: el repintado y el aviso de denegación de servicio quedaban abiertos.
- Hacer `security:audit` estricto sin excepciones: hoy hay avisos solo alcanzables en el CLI de Prisma, en el build de Next o en Windows; bloquearía todo sin proteger nada. La lista con vencimiento obliga a revisarlos.
- `next/font/google` con caché en CI: sigue dependiendo de la red al compilar localmente.

## Límites
- Las excepciones vencen el 2027-03-11; renovarlas exige releer el motivo.
- No se verificó en Vercel ni en staging (solo local); el efecto del repintado en la nube es inferido por usar el mismo build.
- Quedan avisos moderados (`postcss`) documentados en `docs/DEPENDENCY_REACHABILITY.md`.
