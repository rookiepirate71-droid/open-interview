import { describe, expect, it } from "vitest";
import type {
  SessionRecord,
  SessionStore,
  SessionSummary,
} from "../../../packages/shared/src/persistence";
import type { CompetencyJudge } from "../../../packages/engine/src/scoreInterview";
import { backendEngineerRubric } from "../../../packages/rubrics/src/templates/backendEngineer";
import { createSessionService } from "./sessionService";

const summaries: SessionSummary[] = [
  {
    id: "s1",
    rubricVersionId: "rubric-1",
    role: "Backend Engineer",
    model: "llama3",
    overall: 4,
    startedAt: 1,
    endedAt: 2,
    hasReport: true,
    turnCount: 3,
  },
  {
    id: "s2",
    role: "Interview",
    model: "llama3",
    startedAt: 1,
    endedAt: 1,
    hasReport: false,
    turnCount: 0,
  },
];

const record: SessionRecord = {
  id: "s1",
  rubricVersionId: "rubric-1",
  model: "llama3",
  startedAt: 1,
  endedAt: 2,
  transcript: [
    { role: "interviewer", text: "Q" },
    { role: "candidate", text: "A" },
  ],
};

function store(): SessionStore {
  return {
    list: async () => summaries,
    listPage: async () => ({ summaries, total: 5, nextOffset: 2 }),
    listWithRecords: async () => [],
    get: async (id) => (id === "s1" ? record : undefined),
    save: async () => undefined,
    remove: async () => undefined,
  };
}

describe("sessionService", () => {
  it("returns a bounded page of summaries without transcripts or reports", async () => {
    const service = createSessionService(store());
    const page = await service.list({ limit: 2 });

    expect(page.total).toBe(5);
    expect(page.nextOffset).toBe(2);
    expect(page.sessions).toEqual([
      {
        id: "s1",
        rubricVersionId: "rubric-1",
        model: "llama3",
        startedAt: 1,
        endedAt: 2,
        role: "Backend Engineer",
        overall: 4,
        hasReport: true,
        turnCount: 3,
      },
      {
        id: "s2",
        model: "llama3",
        startedAt: 1,
        endedAt: 1,
        role: "Interview",
        hasReport: false,
        turnCount: 0,
      },
    ]);
    expect(page.sessions[0]).not.toHaveProperty("transcript");
    expect(page.sessions[0]).not.toHaveProperty("report");
  });

  it("loads the full transcript only for a single session", async () => {
    const service = createSessionService(store());
    const session = await service.get("s1");

    expect(session?.transcript).toEqual(record.transcript);
    expect(session?.rubricVersionId).toBe("rubric-1");
  });

  it("re-scores a stored interview on the chosen local model", async () => {
    const rescorable: SessionRecord = {
      ...record,
      rubric: backendEngineerRubric,
      answers: [
        {
          competencyId: backendEngineerRubric.competencies[0].id,
          question: "Q",
          answer: "A",
        },
      ],
    };
    let saved: SessionRecord | undefined;
    const service = createSessionService({
      ...store(),
      get: async () => rescorable,
      save: async (next) => {
        saved = next;
      },
    });
    const judge: CompetencyJudge = {
      async judge() {
        return { level: "4", evidence: ["A"], rationale: "Clear." };
      },
    };

    const session = await service.rescore("s1", "qwen2.5:7b", judge);

    expect(session.report?.evaluatorModel).toBe("qwen2.5:7b");
    expect(saved?.rescoredBy).toBe("qwen2.5:7b");
    expect(saved?.report?.evaluatorModel).toBe("qwen2.5:7b");
  });
});
