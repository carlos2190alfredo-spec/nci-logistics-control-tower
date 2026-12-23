/**
 * Autenticador WebAuthn de mentira para las pruebas: una clave ES256 en memoria que firma como lo haría una llave
 * real (atestación «none»). Permite probar la verificación de verdad, incluidas las respuestas alteradas.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";

const b64url = (data: Buffer | Uint8Array) => Buffer.from(data).toString("base64url");
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest();

/** CBOR mínimo: solo los tipos que usan la clave COSE y el objeto de atestación. */
function cbor(value: unknown): Buffer {
  const head = (major: number, length: number) => {
    if (length < 24) return Buffer.from([(major << 5) | length]);
    if (length < 256) return Buffer.from([(major << 5) | 24, length]);
    return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
  };
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (value instanceof Map) {
    return Buffer.concat([head(5, value.size), ...[...value].flatMap(([key, item]) => [cbor(key), cbor(item)])]);
  }
  throw new Error("tipo CBOR no soportado");
}

export function softAuthenticator(defaults: { rpID: string; origin: string }) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credentialId = randomBytes(32);

  const authData = (rpID: string, flags: number, counter: number, attested?: Buffer) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    return Buffer.concat([sha256(rpID), Buffer.from([flags]), count, ...(attested ? [attested] : [])]);
  };
  const clientData = (type: string, challenge: string, origin: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const envelope = { id: b64url(credentialId), rawId: b64url(credentialId), type: "public-key" as const, clientExtensionResults: {} };

  return {
    credentialId: b64url(credentialId),

    register(challenge: string, overrides: { origin?: string; rpID?: string } = {}): RegistrationResponseJSON {
      const cose = cbor(
        new Map<number, unknown>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x!, "base64url")],
          [-3, Buffer.from(jwk.y!, "base64url")],
        ]),
      );
      const length = Buffer.alloc(2);
      length.writeUInt16BE(credentialId.length);
      const attested = Buffer.concat([Buffer.alloc(16), length, credentialId, cose]);
      const attestationObject = cbor(
        new Map<string, unknown>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          // UP | UV | AT
          ["authData", authData(overrides.rpID ?? defaults.rpID, 0x45, 0, attested)],
        ]),
      );
      return {
        ...envelope,
        response: {
          clientDataJSON: b64url(clientData("webauthn.create", challenge, overrides.origin ?? defaults.origin)),
          attestationObject: b64url(attestationObject),
          transports: ["internal"],
        },
      };
    },

    assert(challenge: string, counter: number, overrides: { origin?: string; rpID?: string } = {}): AuthenticationResponseJSON {
      const data = authData(overrides.rpID ?? defaults.rpID, 0x05, counter);
      const client = clientData("webauthn.get", challenge, overrides.origin ?? defaults.origin);
      return {
        ...envelope,
        response: {
          clientDataJSON: b64url(client),
          authenticatorData: b64url(data),
          signature: b64url(sign("sha256", Buffer.concat([data, sha256(client)]), privateKey)),
        },
      };
    },
  };
}
