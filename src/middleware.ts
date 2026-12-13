import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getRequestId, sanitizeRequestId } from "@/lib/observability/request-context";
import { buildCsp } from "@/lib/security/csp";

export function middleware(request: NextRequest) {
  const incoming = sanitizeRequestId(request.headers.get("x-request-id"));
  const requestId = getRequestId(incoming);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  // SEG-11: Next lee la clave de la cabecera de la PETICIÓN y la pone en sus scripts.
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp({ nonce, isDev: process.env.NODE_ENV !== "production" });
  requestHeaders.set("content-security-policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("x-request-id", requestId);
  response.headers.set("Content-Security-Policy", csp);

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|icons/|manifest\\.webmanifest|sw\\.js).*)",
  ],
};
