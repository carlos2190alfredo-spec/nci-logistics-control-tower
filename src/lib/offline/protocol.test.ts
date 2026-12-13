import { describe, expect, it } from "vitest";
import { canonicalizePayload, offlineSyncRequestSchema, parseOfflineSyncRequest, OFFLINE_SCHEMA_VERSION } from "./protocol";

describe("offline protocol", () => {
  it("canonicalizePayload es estable ante reordenamiento de claves", () => {
    const a = canonicalizePayload({ b: 2, a: 1, nested: { z: 9, y: 8 } });
    const b = canonicalizePayload({ nested: { y: 8, z: 9 }, a: 1, b: 2 });
    expect(a).toBe(b);
  });

  it("rechaza actionType desconocido", () => {
    const result = offlineSyncRequestSchema.safeParse({
      schemaVersion: OFFLINE_SCHEMA_VERSION,
      commands: [
        {
          schemaVersion: OFFLINE_SCHEMA_VERSION,
          idempotencyKey: "00000000-0000-4000-8000-000000000000",
          clientQueuedAt: new Date().toISOString(),
          localSequence: 1,
          payload: { actionType: "trip.delete", tripId: "00000000-0000-4000-8000-000000000000" },
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("rechaza transiciones fuera de whitelist", () => {
    const result = offlineSyncRequestSchema.safeParse({
      schemaVersion: OFFLINE_SCHEMA_VERSION,
      commands: [
        {
          schemaVersion: OFFLINE_SCHEMA_VERSION,
          idempotencyKey: "00000000-0000-4000-8000-000000000001",
          clientQueuedAt: new Date().toISOString(),
          localSequence: 1,
          payload: {
            actionType: "trip.transition",
            tripId: "00000000-0000-4000-8000-000000000000",
            nextStatus: "CLOSED",
          },
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("acepta transición válida", () => {
    const result = offlineSyncRequestSchema.safeParse({
      schemaVersion: OFFLINE_SCHEMA_VERSION,
      commands: [
        {
          schemaVersion: OFFLINE_SCHEMA_VERSION,
          idempotencyKey: "00000000-0000-4000-8000-000000000002",
          clientQueuedAt: new Date().toISOString(),
          localSequence: 1,
          payload: {
            actionType: "trip.transition",
            tripId: "00000000-0000-4000-8000-000000000000",
            nextStatus: "EN_ROUTE_TO_ORIGIN",
            note: "En camino",
          },
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rechaza lote demasiado grande", () => {
    const command = {
      schemaVersion: OFFLINE_SCHEMA_VERSION,
      idempotencyKey: "00000000-0000-4000-8000-000000000003",
      clientQueuedAt: new Date().toISOString(),
      localSequence: 1,
      payload: {
        actionType: "trip.transition" as const,
        tripId: "00000000-0000-4000-8000-000000000000",
        nextStatus: "IN_TRANSIT" as const,
      },
    };
    const result = offlineSyncRequestSchema.safeParse({
      schemaVersion: OFFLINE_SCHEMA_VERSION,
      commands: Array.from({ length: 26 }, (_, index) => ({
        ...command,
        idempotencyKey: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        localSequence: index + 1,
      })),
    });
    expect(result.success).toBe(false);
  });

  describe("posición opcional en una transición (ADR-044)", () => {
    const command = (position: unknown) => ({
      schemaVersion: OFFLINE_SCHEMA_VERSION,
      idempotencyKey: "00000000-0000-4000-8000-000000000000",
      clientQueuedAt: "2026-12-04T12:00:00Z",
      localSequence: 1,
      payload: {
        actionType: "trip.transition",
        tripId: "00000000-0000-4000-8000-000000000001",
        nextStatus: "IN_TRANSIT",
        ...(position === undefined ? {} : { position }),
      },
    });
    const parse = (position: unknown) =>
      offlineSyncRequestSchema.parse({ schemaVersion: OFFLINE_SCHEMA_VERSION, commands: [command(position)] }).commands[0].payload;

    it("las acciones sin posición (las ya encoladas) siguen siendo válidas", () => {
      expect(parse(undefined)).toMatchObject({ nextStatus: "IN_TRANSIT" });
    });

    it("conserva una lectura bien formada", () => {
      const payload = parse({ latitude: 8.98, longitude: -79.5, accuracyM: 10, capturedAt: "2026-12-04T11:59:55Z" });
      expect(payload).toMatchObject({ position: { latitude: 8.98, longitude: -79.5, accuracyM: 10 } });
    });

    it.each([
      ["coordenadas fuera de rango", { latitude: 120, longitude: 0, capturedAt: "2026-12-04T11:59:55Z" }],
      ["tipos erróneos", { latitude: "8.9", longitude: -79.5, capturedAt: "2026-12-04T11:59:55Z" }],
      ["sin hora", { latitude: 8.9, longitude: -79.5 }],
      ["basura", "hola"],
    ])("una lectura mal formada (%s) se descarta sin rechazar la acción", (_name, position) => {
      const payload = parse(position) as { position?: unknown; nextStatus: string };
      expect(payload.nextStatus).toBe("IN_TRANSIT");
      expect(payload.position).toBeUndefined();
    });
  });
});

describe("parseOfflineSyncRequest (ADR-066)", () => {
  const command = (description: string, idempotencyKey = "11111111-1111-4111-8111-111111111111") => ({
    schemaVersion: 1,
    idempotencyKey,
    clientQueuedAt: "2026-01-01T00:00:00.000Z",
    localSequence: 1,
    payload: { actionType: "trip.incident", tripId: "22222222-2222-4222-8222-222222222222", category: "Retraso", internalDescription: description },
  });

  it("rechaza solo el comando inválido y conserva el resto", () => {
    const parsed = parseOfflineSyncRequest({
      schemaVersion: 1,
      commands: [command("Detalle válido"), command("x".repeat(501), "33333333-3333-4333-8333-333333333333")],
    });
    expect(parsed?.commands).toHaveLength(1);
    expect(parsed?.invalid).toMatchObject([
      { idempotencyKey: "33333333-3333-4333-8333-333333333333", status: "REJECTED", errorCode: "INVALID_PAYLOAD", retryable: false },
    ]);
  });

  it("rechaza el lote si el sobre está mal o un comando no trae clave", () => {
    expect(parseOfflineSyncRequest({ schemaVersion: 1, commands: [] })).toBeNull();
    expect(parseOfflineSyncRequest({ schemaVersion: 1, commands: [{ payload: {} }] })).toBeNull();
  });
});
