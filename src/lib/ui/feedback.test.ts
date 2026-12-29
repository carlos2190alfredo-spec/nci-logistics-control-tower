import { describe, expect, it } from "vitest";
import { FeedbackStatus, FeedbackType } from "@/generated/prisma";
import { FEEDBACK_STATUSES, FEEDBACK_TYPES, feedbackPriorityBadge, isFeedbackPriority, summarizeFeedback } from "./feedback";

describe("comentarios", () => {
  it("cada estado y cada tipo de la base tiene su opción en pantalla", () => {
    expect(FEEDBACK_STATUSES.map((item) => item.value).sort()).toEqual(Object.values(FeedbackStatus).sort());
    expect(FEEDBACK_TYPES.map((item) => item.value).sort()).toEqual(Object.values(FeedbackType).sort());
  });

  it("la prioridad se muestra en español", () => {
    expect(["HIGH", "MEDIUM", "LOW"].map((value) => feedbackPriorityBadge(value).label)).toEqual(["Alta", "Media", "Baja"]);
    expect(isFeedbackPriority("URGENT")).toBe(false);
  });

  it("abiertos, resueltos y descartados suman el total", () => {
    const rows = Object.values(FeedbackStatus).map((status, index) => ({ status, _count: index + 1 }));
    const summary = summarizeFeedback(rows);
    expect(summary.total).toBe(28);
    expect(summary.open + summary.resolved + summary.declined).toBe(summary.total);
  });
});
