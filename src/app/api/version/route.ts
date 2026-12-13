import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

/**
 * Versión desplegada (ADR-066, UI-06): una app que lleva horas abierta la compara con la que vio al cargar y avisa.
 * Es un identificador de build, sin datos de nadie.
 */
export const dynamic = "force-dynamic";

async function buildVersion() {
  const platform = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA;
  if (platform) return platform;
  try {
    return (await readFile(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8")).trim();
  } catch {
    return "local";
  }
}

export async function GET() {
  return NextResponse.json({ version: await buildVersion() }, { headers: { "Cache-Control": "no-store" } });
}
