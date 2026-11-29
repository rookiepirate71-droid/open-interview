import { describe, expect, it } from "vitest";
import type { ExtractionView } from "../../../../../../packages/shared/src/desktopApi";
import type { Competency } from "../../../../../../packages/shared/src/rubric";
import { backendEngineerRubric } from "../../../../../../packages/rubrics/src/templates/backendEngineer";
import {
  appendCompetency,
  applyCompetencyEdit,
  planSave,
} from "./rubricEdits";

function draftView(
  overrides: { sourceText?: string } = {},
): ExtractionView {
  return {
    draft: {
      id: "draft-1",
      rubricId: "rubric-1",
      version: 1,
      rubric: structuredClone(backendEngineerRubric),
      sources: [
        {
          competencyId: backendEngineerRubric.competencies[0].id,
          spanText: "problem solving",
          inferred: false,
        },
      ],
      approved: false,
      createdAt: 1,
      issues: [],
      ...overrides,
    },
  } as unknown as ExtractionView;
}

describe("applyCompetencyEdit", () => {
  it("appends the edited competency at the end without duplicating it", () => {
    const rubric = structuredClone(backendEngineerRubric);
    const originalIds = rubric.competencies.map((entry) => entry.id);
    const edited = rubric.competencies[1];
    const next: Competency = { ...edited, name: "Edited" };
    const result = applyCompetencyEdit({ rubric, added: [], next });

    expect(result.error).toBeUndefined();
    expect(result.rubric.competencies.map((entry) => entry.id)).toEqual([
      ...originalIds.filter((id) => id !== edited.id),
      edited.id,
    ]);
    expect(result.rubric.competencies.at(-1)?.name).toBe("Edited");
  });

  it("returns the first validation error and leaves the rubric untouched", () => {
    const rubric = structuredClone(backendEngineerRubric);
    const next = { ...rubric.competencies[0], weight: 60 };
    const result = applyCompetencyEdit({ rubric, added: [], next });

    expect(result.error).toContain("weight");
    expect(result.rubric).toBe(rubric);
  });
});

describe("appendCompetency", () => {
  it("allocates a free id and returns the edit prompt", () => {
    const rubric = structuredClone(backendEngineerRubric);
    const result = appendCompetency({ rubric, added: [] });

    expect(result.competency.id).toBe("competency-1");
    expect(result.rubric.competencies).toHaveLength(
      rubric.competencies.length + 1,
    );
    expect(result.error).toMatch(/Fill in the new competency/);
  });

  it("avoids ids already used by pending additions", () => {
    const rubric = structuredClone(backendEngineerRubric);
    const result = appendCompetency({
      rubric,
      added: [{ ...rubric.competencies[0], id: "competency-1" }],
    });

    expect(result.competency.id).toBe("competency-2");
  });
});

describe("planSave", () => {
  it("builds a save payload with the role as the name", () => {
    const plan = planSave({ draft: draftView(), dropped: [] });

    expect(plan.ok).toBe(true);
    if (!plan.ok) {
      return;
    }
    expect(plan.input.name).toBe("Backend engineer");
    expect(plan.input.rubric.competencies.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
    expect(plan.input.sources).toHaveLength(1);
    expect(plan.input.sourceText).toBeUndefined();
  });

  it("includes source text only when present", () => {
    const plan = planSave({ draft: draftView({ sourceText: "posting" }), dropped: [] });
    expect(plan.ok && plan.input.sourceText).toBe("posting");
  });

  it("rejects dropping a weighted competency before reweighting", () => {
    const dropped = [backendEngineerRubric.competencies[0].id];
    const plan = planSave({ draft: draftView(), dropped });

    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.error).toContain("weight");
    }
  });

  it("rejects an empty competency list", () => {
    const dropped = backendEngineerRubric.competencies.map((entry) => entry.id);
    const plan = planSave({ draft: draftView(), dropped });

    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.error).toContain("1 to 8");
    }
  });
});
