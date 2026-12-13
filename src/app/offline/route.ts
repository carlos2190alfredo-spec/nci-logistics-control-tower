/**
 * Pantalla «Sin conexión» (ADR-066, UI-01/UI-02). Es HTML autónomo a propósito: el service worker la guarda al
 * instalarse y debe pintarse entera sin pedir nada más (ni scripts, ni hojas de estilo, ni fuentes). «Reintentar» es
 * un enlace a la dirección actual, así que vuelve a la pantalla que se estaba abriendo. No lleva ningún dato.
 */
export const dynamic = "force-static";

const HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sin conexión — NCI Logistics</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:#f4efe4;color:#0b2338;font:16px/1.5 system-ui,sans-serif;text-align:center}
  main{max-width:22rem}
  h1{font-size:1.5rem;margin:0 0 .5rem}
  p{margin:0 0 1.5rem}
  a{display:inline-flex;min-height:44px;align-items:center;padding:0 24px;border-radius:999px;background:#0b2338;color:#fff;font-weight:600;text-decoration:none}
</style>
</head>
<body>
<main>
  <h1>Sin conexión</h1>
  <p>No hay señal en este momento. Lo que ya guardó sigue en este dispositivo y se enviará cuando vuelva la conexión.</p>
  <a href="">Reintentar</a>
</main>
</body>
</html>`;

export function GET() {
  return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
}
