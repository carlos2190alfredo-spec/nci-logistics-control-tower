import { NextResponse } from "next/server";
import { parseDeviceReport } from "@/lib/domain/live-location";
import { hashToken } from "@/lib/server/crypto";
import { clientIpFrom, readCappedBody } from "@/lib/server/http-security";
import { recordLivePoint, resolveDeviceCode, touchDevice } from "@/lib/server/live-location";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * Recibe los puntos de Traccar Client (ADR-073): un POST de formulario con `id`, `lat`, `lon`, `timestamp` y
 * `accuracy`. No usa cookies: la empresa y la cuenta salen del código del teléfono, que viaja en el cuerpo y
 * nunca en la URL (no queda en registros de acceso).
 *
 * El cliente reintenta sin fin todo lo que no sea 2xx y bloquea su cola: con un código válido se responde 200
 * aunque el punto se descarte (sin viaje en curso, sin consentimiento, ilegible).
 */
const MAX_BODY_BYTES = 4 * 1024;

const reply = (status: number, headers?: Record<string, string>) =>
  new NextResponse(null, { status, headers: { "Cache-Control": "no-store", ...headers } });

const limited = (seconds: number) => reply(429, { "Retry-After": String(seconds) });

export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return reply(415);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return reply(413);

  const byIp = await enforceRateLimit({ scope: "live_position.device_ip", key: hashToken(clientIpFrom(request)), limit: 300, windowSeconds: 60 });
  if (!byIp.allowed) return limited(byIp.retryAfterSeconds);

  const capped = await readCappedBody(request, MAX_BODY_BYTES);
  if (!capped) return reply(413);
  const body = await capped.text();
  const report = parseDeviceReport(new URLSearchParams(body));
  if (!report) return reply(401);
  const device = await resolveDeviceCode(report.code);
  if (!device) return reply(401);

  const byDevice = await enforceRateLimit({ scope: "live_position.device", key: device.id, limit: 60, windowSeconds: 60 });
  if (!byDevice.allowed) return limited(byDevice.retryAfterSeconds);

  if (report.point) {
    const outcome = await recordLivePoint({ tenantId: device.tenantId, userId: device.userId, point: report.point, source: "DEVICE" });
    if (outcome.stored) await touchDevice(device.id);
  }
  return reply(200);
}

export const dynamic = "force-dynamic";
