import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtractionModel } from "../../../packages/rubrics/src/extractRubric";
import { backendEngineerProfile } from "../../../packages/rubrics/src/profiles/backendEngineer";
import type {
  RubricStore,
  RubricVersionRecord,
} from "../../../packages/shared/src/persistence";
import type { Rubric } from "../../../packages/shared/src/rubric";
import type { Workspace } from "../../../packages/shared/src/workspace";

const local = vi.hoisted(() => ({ model: undefined as unknown }));

vi.mock("../../../packages/providers/src/localProviders", () => ({
  createLocalExtractionModel: () => local.model,
}));

const { createRubricService } = await import("./rubricService");

const workspace: Workspace = {
  profiles: [backendEngineerProfile],
  vocabulary: [],
  defaultDurationMinutes: 45,
  localOnly: true,
  features: {
    practiceMode: true,
    cloudProviders: false,
    micTest: true,
    bargeIn: true,
  },
  customProfileIds: [],
  overriddenProfileIds: [],
  problems: [],
};

const jobDescription = `Senior Backend Engineer

Responsibilities
- Design APIs and services backed by Postgres and Kafka

Requirements
- Strong distributed systems experience
`;

afterEach(() => {
  vi.restoreAllMocks();
  local.model = undefined;
});

describe("rubric service extraction deadline", () => {
  it("keeps a running extraction bounded to the configured 45-minute job cap and saves no partial draft", async () => {
    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    const saveDraft = vi.fn();
    const model: ExtractionModel = {
      generate: async (_prompt, { signal }) => {
        markStarted();
        return await new Promise((_resolve, reject) => {
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          signal?.addEventListener(
            "abort",
            () => reject(signal.reason),
            { once: true },
          );
        });
      },
    };
    local.model = model;

    const service = createRubricService({
      store: { saveDraft } as unknown as RubricStore,
      workspace,
      providerOptions: () => ({}),
    });
    const pending = service.extract({ text: jobDescription, model: "local-test" });
    await started;

    expect(timeout).toHaveBeenCalledWith(45 * 60_000);
    controller.abort(new DOMException("deadline", "TimeoutError"));
    await expect(pending).rejects.toThrow("Rubric extraction exceeded the 45-minute limit");
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("does not save a completed generation after the user cancels before persistence", async () => {
    const controller = new AbortController();
    const saveDraft = vi.fn();
    const model: ExtractionModel = {
      generate: async (prompt, { onProgress }) => {
        onProgress?.();
        if ((prompt.format.required as string[] | undefined)?.includes("competencies")) {
          return { competencies: [] };
        }
        return {
          signals: ["signal one", "signal two", "signal three"],
          questions: [{ text: "Question one?" }, { text: "Question two?" }],
          anchors: { "1": "one", "2": "two", "3": "three", "4": "four", "5": "five" },
        };
      },
    };
    local.model = model;
    const service = createRubricService({
      store: { saveDraft } as unknown as RubricStore,
      workspace,
      providerOptions: () => ({}),
    });

    await expect(
      service.extract(
        { text: jobDescription, model: "local-test" },
        {
          signal: controller.signal,
          onProgress: (progress) => {
            if (
              progress.phase === "writing-competencies" &&
              progress.completed === progress.total &&
              progress.total > 0
            ) {
              controller.abort(new DOMException("cancelled", "AbortError"));
            }
          },
        },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(saveDraft).not.toHaveBeenCalled();
  });
});

const validRubric: Rubric = {
  $id: "rubric.v1",
  role: "Senior Backend Engineer",
  level: "senior",
  duration_minutes: 45,
  competencies: [
    {
      id: "distributed-systems",
      name: "Distributed systems",
      weight: 100,
      signals: [
        "Explains a consistency trade-off",
        "Names a failure mode",
        "Describes a recovery path",
      ],
      questions: [
        { text: "Tell me about a distributed system you designed." },
        { text: "What failed, and how did you recover?" },
      ],
      anchors: {
        "1": "No example",
        "2": "Vague example",
        "3": "Adequate example",
        "4": "Strong example",
        "5": "Exceptional example",
      },
    },
  ],
  rules: { max_followups_per_competency: 1, must_cover: [] },
};

function rubricRecord(
  overrides: Partial<RubricVersionRecord> = {},
): RubricVersionRecord {
  return {
    id: "version-1",
    rubricId: "rubric-1",
    version: 1,
    rubric: validRubric,
    sources: [],
    approved: false,
    createdAt: 1,
    issues: [],
    ...overrides,
  };
}

function fakeStore(overrides: Partial<RubricStore> = {}): RubricStore {
  return {
    list: vi.fn(async () => []),
    saveDraft: vi.fn(),
    approve: vi.fn(),
    get: vi.fn(async () => undefined),
    latestApproved: vi.fn(async () => undefined),
    remove: vi.fn(),
    ...overrides,
  } as RubricStore;
}

describe("rubric approval and resolution", () => {
  it("refuses to approve a version that does not exist", async () => {
    const approve = vi.fn();
    const service = createRubricService({
      store: fakeStore({ approve }),
      workspace,
      providerOptions: () => ({}),
    });

    await expect(service.approveRubric("missing")).rejects.toThrow(
      "no longer exists",
    );
    expect(approve).not.toHaveBeenCalled();
  });

  it("refuses to approve an invalid rubric and never displaces the approved version", async () => {
    const approve = vi.fn();
    const invalid = rubricRecord({
      rubric: {
        ...validRubric,
        competencies: [{ ...validRubric.competencies[0], weight: 30 }],
      },
    });
    const service = createRubricService({
      store: fakeStore({
        get: vi.fn(async () => invalid),
        approve,
      }),
      workspace,
      providerOptions: () => ({}),
    });

    await expect(service.approveRubric(invalid.id)).rejects.toThrow(
      "not usable yet",
    );
    expect(approve).not.toHaveBeenCalled();
  });

  it("approves only after validation and returns the approved record", async () => {
    const stored = rubricRecord();
    const approved = rubricRecord({ approved: true });
    const approve = vi.fn(async () => approved);
    const service = createRubricService({
      store: fakeStore({
        get: vi.fn(async () => stored),
        approve,
      }),
      workspace,
      providerOptions: () => ({}),
    });

    await expect(service.approveRubric(stored.id)).resolves.toEqual(approved);
    expect(approve).toHaveBeenCalledWith(stored.id);
  });

  it("refuses to resolve a draft rubric for an interview", async () => {
    const draft = rubricRecord();
    const service = createRubricService({
      store: fakeStore({ get: vi.fn(async () => draft) }),
      workspace,
      providerOptions: () => ({}),
    });

    await expect(service.resolveRubric(draft.id)).rejects.toThrow(
      "Approve the rubric",
    );
  });

  it("refuses to resolve an approved record whose rubric no longer validates", async () => {
    const tampered = rubricRecord({
      approved: true,
      rubric: { ...validRubric, competencies: [] },
    });
    const service = createRubricService({
      store: fakeStore({ get: vi.fn(async () => tampered) }),
      workspace,
      providerOptions: () => ({}),
    });

    await expect(service.resolveRubric(tampered.id)).rejects.toThrow(
      "not usable yet",
    );
  });

  it("resolves the latest approved rubric for a new interview", async () => {
    const approved = rubricRecord({ approved: true });
    const service = createRubricService({
      store: fakeStore({ latestApproved: vi.fn(async () => approved) }),
      workspace,
      providerOptions: () => ({}),
    });

    await expect(service.resolveRubric()).resolves.toEqual({
      rubric: validRubric,
      versionId: approved.id,
    });
  });
});
