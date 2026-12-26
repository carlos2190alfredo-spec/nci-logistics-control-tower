import { config } from "dotenv";

/**
 * Las pruebas de navegador leen la base desde el propio proceso de Playwright, que no lee `.env.local` como hace
 * Next. Si `DATABASE_URL` no está exportada se carga ese archivo; lo ya definido no se toca (en CI está exportada).
 */
export function loadLocalEnvForE2E(env: NodeJS.ProcessEnv = process.env, path = ".env.local") {
  if (env.DATABASE_URL) return;
  config({ path, processEnv: env as Record<string, string>, quiet: true });
}
