import { describe, expect, it } from "vitest";
import type { DocumentVisibility } from "@/generated/prisma";
import {
  EVIDENCE_DOCUMENT_VISIBILITY,
  customerReadableDocumentWhere,
  evidenceDocumentIdsToPublish,
  isEvidenceFileReadable,
  isPodObjectKey,
  proofApprovalBlock,
  releasedProofPhotoIds,
} from "@/lib/domain/proof-evidence";

const PROOF = "proof-1";

function doc(
  id: string,
  overrides: Partial<{ proofId: string | null; objectKey: string; visibility: DocumentVisibility }> = {},
) {
  return {
    id,
    proofId: PROOF,
    objectKey: `tenants/acme/trips/TR-1/evidence/${id}.jpg`,
    visibility: "INTERNAL" as DocumentVisibility,
    ...overrides,
  };
}

describe("proof evidence visibility (AT-05)", () => {
  it("creates driver evidence as INTERNAL", () => {
    expect(EVIDENCE_DOCUMENT_VISIBILITY).toBe("INTERNAL");
  });

  it("publishes only the INTERNAL, non-POD documents linked to the approved proof", () => {
    const ids = evidenceDocumentIdsToPublish(
      [
        doc("photo-a"),
        // Un PDF subido por el conductor SI es evidencia (el POD se distingue por su clave).
        doc("evidence-pdf", { objectKey: "tenants/acme/trips/TR-1/evidence/acta.pdf" }),
        doc("pod", { objectKey: "tenants/acme/trips/TR-1/pod/TR-1-pod.pdf" }),
        doc("other-proof", { proofId: "proof-2" }),
        doc("unlinked", { proofId: null }),
        doc("already-visible", { visibility: "CUSTOMER_VISIBLE" }),
        doc("driver-only", { visibility: "DRIVER_VISIBLE" }),
      ],
      PROOF,
    );
    expect(ids).toEqual(["photo-a", "evidence-pdf"]);
  });

  it("reconoce el POD por su clave de objeto, no por el MIME", () => {
    expect(isPodObjectKey("tenants/acme/trips/TR-1/pod/TR-1-pod.pdf")).toBe(true);
    expect(isPodObjectKey("tenants/acme/trips/TR-1/evidence/acta.pdf")).toBe(false);
    // CR-05: una empresa llamada «pod» no convierte sus evidencias en POD.
    expect(isPodObjectKey("tenants/pod/trips/TR-1/evidence/a.jpg")).toBe(false);
    expect(isPodObjectKey("tenants/pod/trips/TR-1/pod/TR-1-pod.pdf")).toBe(true);
    // Un POD guardado con otra disposición sigue siéndolo.
    expect(isPodObjectKey("tenants/acme/pod/TR-1.pdf")).toBe(true);
  });

  it("publishes nothing when the proof has no pending evidence", () => {
    expect(evidenceDocumentIdsToPublish([], PROOF)).toEqual([]);
    expect(evidenceDocumentIdsToPublish([doc("x", { proofId: "other" })], PROOF)).toEqual([]);
  });

  it("limits customer reads to their own tenant/account, CUSTOMER_VISIBLE and approved proofs", () => {
    const where = customerReadableDocumentWhere({ tenantId: "tenant-1", customerAccountId: "account-1" });
    expect(where).toMatchObject({
      tenantId: "tenant-1",
      customerAccountId: "account-1",
      visibility: "CUSTOMER_VISIBLE",
    });
    expect(where.OR).toEqual([{ proofId: null }, { proof: { is: { status: "APPROVED" } } }]);
  });
});

describe("isEvidenceFileReadable (ADR-059)", () => {
  const evidence = { objectKey: "tenants/acme/trips/TR-1/evidence/a.jpg", uploadedById: "user-1" };

  it("abre un archivo con adjunto solo cuando está AVAILABLE", () => {
    expect(isEvidenceFileReadable({ ...evidence, attachmentStatus: "AVAILABLE" })).toBe(true);
    for (const attachmentStatus of ["QUARANTINE", "PENDING_SCAN", "SCANNING", "CLEAN", "INFECTED", "REJECTED"] as const) {
      expect(isEvidenceFileReadable({ ...evidence, attachmentStatus }), attachmentStatus).toBe(false);
    }
  });

  it("sin adjunto falla cerrado, salvo el POD del servidor y las filas heredadas sin autor", () => {
    expect(isEvidenceFileReadable({ ...evidence, attachmentStatus: null })).toBe(false);
    expect(
      isEvidenceFileReadable({ attachmentStatus: null, uploadedById: "user-1", objectKey: "tenants/acme/trips/TR-1/pod/TR-1-pod.pdf" }),
    ).toBe(true);
    expect(isEvidenceFileReadable({ ...evidence, attachmentStatus: null, uploadedById: null })).toBe(true);
  });
});

describe("foto liberada para aprobar (COD-09, ADR-077)", () => {
  const key = (name: string) => `tenants/acme/trips/TR-1/evidence/${name}`;
  const photo = (overrides: Record<string, unknown> = {}) => ({
    id: "d1", proofId: PROOF, objectKey: key("a.jpg"), mimeType: "image/jpeg", uploadedById: "user-1" as string | null, ...overrides,
  });
  const file = (overrides: Record<string, unknown> = {}) => ({
    proofId: PROOF as string | null, objectKey: key("a.jpg") as string | null, mimeType: "image/jpeg", status: "AVAILABLE" as const, rejectedAt: null as Date | null, ...overrides,
  });

  it("cuenta una imagen ligada a la entrega con su archivo AVAILABLE (o una fila heredada sin autor)", () => {
    expect(releasedProofPhotoIds(PROOF, [photo()], [file()])).toEqual(["d1"]);
    expect(releasedProofPhotoIds(PROOF, [photo({ uploadedById: null })], [])).toEqual(["d1"]);
    expect(proofApprovalBlock(PROOF, [photo()], [file()])).toBeNull();
  });

  it("no cuenta PDF, POD, documentos de otra entrega o sueltos, ni archivos sin liberar", () => {
    const pdf = photo({ mimeType: "application/pdf" });
    const pod = photo({ objectKey: "tenants/acme/trips/TR-1/pod/TR-1-pod.pdf", mimeType: "image/png" });
    for (const documents of [[], [pdf], [pod], [photo({ proofId: "otra" })], [photo({ proofId: null })]]) {
      expect(releasedProofPhotoIds(PROOF, documents, [file()])).toEqual([]);
    }
    for (const status of ["QUARANTINE", "PENDING_SCAN", "SCANNING", "CLEAN", "INFECTED", "REJECTED"] as const) {
      expect(releasedProofPhotoIds(PROOF, [photo()], [file({ status })]), status).toEqual([]);
    }
    expect(releasedProofPhotoIds(PROOF, [photo()], [])).toEqual([]);
  });

  it("el motivo distingue la foto que aún se revisa de la que no existe", () => {
    const pending = [file({ status: "PENDING_SCAN", objectKey: null })];
    expect(proofApprovalBlock(PROOF, [], pending)).toMatch(/revisión de seguridad/);
    for (const files of [
      [],
      [file({ status: "INFECTED" })],
      [file({ status: "PENDING_SCAN", mimeType: "application/pdf" })],
      [file({ status: "PENDING_SCAN", proofId: "otra" })],
      [file({ status: "PENDING_SCAN", rejectedAt: new Date() })],
    ]) {
      expect(proofApprovalBlock(PROOF, [], files)).toMatch(/no tiene ninguna foto[\s\S]*Rechace la evidencia/);
    }
  });
});
