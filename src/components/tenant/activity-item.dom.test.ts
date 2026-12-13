// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { ActivityItem } from "@/components/tenant/activity-item";
import { mount, unmountAll } from "@/components/ui/dom-test-utils";
import { el as h } from "@/components/ui/test-element";
import type { NotificationDelivery } from "@/generated/prisma";

afterEach(unmountAll);

const item = (status: NotificationDelivery["status"], channel: NotificationDelivery["channel"] = "EMAIL") =>
  h(ActivityItem, {
    notification: { channel, status, subject: "Aviso", createdAt: new Date("2026-12-13T12:00:00.000Z") } as NotificationDelivery,
  });

describe("ActivityItem: un correo que no salió se ve (INT-12)", () => {
  it.each([
    ["FAILED", "No enviado"],
    ["QUEUED", "En cola"],
  ] as const)("marca %s", async (status, label) => {
    const { container } = await mount(item(status));
    expect(container.textContent).toContain(label);
  });

  it("no marca lo enviado ni los avisos que no son correo", async () => {
    for (const element of [item("SENT"), item("FAILED", "PORTAL")]) {
      const { container } = await mount(element);
      expect(container.textContent).not.toMatch(/No enviado|En cola/);
    }
  });
});
