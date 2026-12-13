import { mkdtemp, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runScheduledBackup, type ScheduledBackupDeps } from "./scheduled-run";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

async function setup(previous: string[] = []) {
  root = await mkdtemp(join(tmpdir(), "nci-backup-"));
  for (const name of previous) await mkdir(join(root, name));
  const deps: ScheduledBackupDeps = {
    create: vi.fn(async () => ({ entries: 3 })),
    verify: vi.fn(async () => ({ valid: true, errors: [] })),
    record: vi.fn(async () => undefined),
    alert: vi.fn(async () => undefined),
    resolve: vi.fn(async () => undefined),
  };
  return deps;
}

const NOW = new Date("2026-12-13T07:00:00.000Z");
const run = (deps: ScheduledBackupDeps, keep = 3) => runScheduledBackup({ outputDir: root, keep, now: NOW }, deps);

describe("respaldo programado (INT-08)", () => {
  it("crea, verifica, lo deja registrado y resuelve la alerta", async () => {
    const deps = await setup();
    expect(await run(deps)).toMatchObject({ ok: true });
    expect(deps.verify).toHaveBeenCalledWith(join(root, "scheduled-2026-12-13_07-00-00"));
    expect(deps.record).toHaveBeenCalledWith(expect.objectContaining({ status: "SUCCESS", summary: expect.objectContaining({ entries: 3 }) }));
    expect(deps.resolve).toHaveBeenCalled();
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it("con copia externa la sube y lo anota; si la subida falla, cuenta como fallo y no borra nada", async () => {
    const old = ["scheduled-2026-12-09_07-00-00", "scheduled-2026-12-10_07-00-00"];
    const deps = await setup(old);
    deps.upload = vi.fn(async () => undefined);
    await run(deps);
    expect(deps.upload).toHaveBeenCalledWith(join(root, "scheduled-2026-12-13_07-00-00"), "scheduled-2026-12-13_07-00-00");
    expect(deps.record).toHaveBeenLastCalledWith(expect.objectContaining({ summary: expect.objectContaining({ offsite: true }) }));

    deps.upload = vi.fn(async () => Promise.reject(new Error("sin red")));
    expect(await run(deps, 1)).toMatchObject({ ok: false, removed: [] });
    expect(deps.record).toHaveBeenLastCalledWith(expect.objectContaining({ status: "FAILED" }));
  });

  it("borra los más viejos solo después de uno bueno, y nunca carpetas que no son suyas", async () => {
    const old = ["scheduled-2026-12-09_07-00-00", "scheduled-2026-12-10_07-00-00", "scheduled-2026-12-11_07-00-00", "manual-importante"];
    const deps = await setup(old);
    await run(deps);
    expect((await readdir(root)).sort()).toEqual(
      ["manual-importante", "scheduled-2026-12-10_07-00-00", "scheduled-2026-12-11_07-00-00", "scheduled-2026-12-13_07-00-00"],
    );
  });

  it.each(["create", "verify"] as const)("si falla «%s», lo registra, avisa y no borra nada", async (step) => {
    const old = ["scheduled-2026-12-09_07-00-00", "scheduled-2026-12-10_07-00-00", "scheduled-2026-12-11_07-00-00"];
    const deps = await setup(old);
    if (step === "create") deps.create = vi.fn(async () => Promise.reject(new Error("pg_dump falló")));
    else deps.verify = vi.fn(async () => ({ valid: false, errors: ["checksum mismatch"] }));
    expect(await run(deps, 1)).toMatchObject({ ok: false });
    expect(deps.record).toHaveBeenCalledWith(expect.objectContaining({ status: "FAILED" }));
    expect(deps.alert).toHaveBeenCalled();
    expect(await readdir(root)).toEqual(expect.arrayContaining(old));
  });
});
