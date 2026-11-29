import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rubric } from "../../../../packages/shared/src/rubric";
import type {
  CompetencyJudge,
  JudgeInput,
} from "../../../../packages/engine/src/scoreInterview";
import type { VoiceTurnDependencies } from "../../../../packages/engine/src/runVoiceTurn";
import { directiveCompetencyId } from "../../../../packages/engine/src/interviewFlow";
import type { ClientSessionMetrics } from "../../../../packages/shared/src/sessionMetrics";
import {
  validateIpcRequest,
  validateIpcResponse,
} from "../../../../packages/shared/src/ipcSchema";
import type { AppComposition } from "../composition";
import { createSession, type InterviewSession } from "../session";
import { FileSessionStore } from "../sessionStore";
import { createSessionService } from "../sessionService";
import type { DesktopHandlers } from "./handlers";

/**
 * `voice:end` is the one IPC call a candidate cannot retry: the interview is
 * already over, and the record only reaches disk if it succeeds. These tests
 * drive the real handler — the same object `register.ts` binds to
 * `ipcMain.handle` — against a real session, store and service, so the metrics
 * payload is judged at the boundary rather than in a helper.
 *
 * The two directions are not symmetrical:
 * - a payload the runtime rules refuse must not block the end, and must not
 *   vanish without a trace;
 * - a payload they accept must land on the record exactly as `sessions:get`
 *   returns it, or typed-turn metrics can regress without a red test.
 */

const electron = vi.hoisted(() => ({
  powerSaveBlocker: {
    start: () => 1,
    stop: () => undefined,
    isStarted: () => false,
  },
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => "unused",
    getAppPath: () => "unused",
    getName: () => "Open Interview",
    getVersion: () => "0.0.0",
    isPackaged: false,
  },
  powerMonitor: { isOnBatteryPower: () => false, on: () => undefined },
  powerSaveBlocker: electron.powerSaveBlocker,
  shell: { openExternal: async () => undefined },
  dialog: {
    showMessageBox: async () => ({ response: 0 }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
  },
  systemPreferences: { getMediaAccessStatus: () => "granted" },
  session: {},
}));

const { createHandlers } = await import("./handlers");

function competency(id: string, weight: number): Rubric["competencies"][number] {
  return {
    id,
    name: `${id} competency`,
    weight,
    signals: [`${id} signal one`, `${id} signal two`, `${id} signal three`],
    questions: [{ text: `About ${id}, first?` }, { text: `About ${id}, again?` }],
    anchors: {
      "1": `${id} worst`,
      "2": `${id} weak`,
      "3": `${id} fine`,
      "4": `${id} good`,
      "5": `${id} best`,
    },
  };
}

const rubric: Rubric = {
  $id: "rubric.v1",
  role: "Payments engineer",
  level: "mid",
  duration_minutes: 20,
  competencies: [competency("a", 60), competency("b", 40)],
  rules: { max_followups_per_competency: 1, must_cover: [] },
};

const validMetrics: ClientSessionMetrics = {
  audioLevelPeak: 0,
  audioLevelAverage: 0,
  deviceChanges: 0,
  reconnects: 0,
  droppedTurns: 0,
  turnCount: 3,
  turnLatencyP50Ms: 900,
  turnLatencyP95Ms: 1_400,
};

function providers(): VoiceTurnDependencies {
  return {
    speechToText: {
      async transcribe() {
        return { text: "I measured the query." };
      },
    },
    interviewer: {
      async respond(_messages, { directive } = {}) {
        const competencyId = directive
          ? directiveCompetencyId(directive)
          : undefined;
        return competencyId
          ? `Next question about ${competencyId}?`
          : "Follow-up?";
      },
    },
    textToSpeech: {
      async synthesize() {
        return new Uint8Array([0, 1, 2, 3]);
      },
    },
  };
}

function judge(): CompetencyJudge {
  return {
    async judge(_input: JudgeInput) {
      return { level: "3", evidence: ["measured"], rationale: "Fine." };
    },
  };
}

/** A finished typed interview: answers recorded, closing turn taken. */
async function finishTypedInterview(session: InterviewSession): Promise<void> {
  await session.startSession("local-test-model");
  await session.submitText("I measured the query before changing it.");
  await session.submitText("Then I added an index on the tenant column.");
  await session.requestEndConfirmation();
  await session.submitText("Yes, that is all.");
}

let handlers: DesktopHandlers;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "open-interview-end-"));
  const store = new FileSessionStore(join(directory, "sessions.json"));
  const interview = createSession({
    openingMode: "competency",
    resolveRubric: async () => ({ rubric, versionId: "version-1" }),
    assertBrainReady: async () => undefined,
    providersFor: () => providers(),
    judgeFor: () => judge(),
    openingQuestion: async () => "Walk me through a recent project?",
    saveCompleted: (record) => store.save(record),
  });
  handlers = createHandlers({
    interview,
    sessionService: createSessionService(store),
  } as unknown as AppComposition);
  await finishTypedInterview(interview);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

describe("voice:end at the IPC boundary", () => {
  it("drops metrics it cannot trust, leaves a trace, and still saves the interview", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Above the runtime cap but inside the request contract: the one shape that
    // reaches the handler and is refused there. A non-finite or mistyped value
    // never gets this far — the request contract rejects it before the handler
    // and the end throws instead (reported separately, not pinned here).
    const metrics = { ...validMetrics, turnCount: 2_000_000 };

    const request = validateIpcRequest("voice:end", [
      { clearTranscript: false, metrics },
    ]);
    expect(request.ok ? [] : request.errors).toEqual([]);

    await expect(
      handlers.endSession({ clearTranscript: false, metrics }),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("session metrics rejected");

    const page = await handlers.listSessions({});
    expect(page.sessions).toHaveLength(1);
    const view = await handlers.getSession(page.sessions[0].id);
    expect(validateIpcResponse("sessions:get", view).ok).toBe(true);
    // The interview survived; only the diagnostic was dropped.
    expect(view?.hasReport).toBe(true);
    expect(view?.metrics).toBeUndefined();
  });

  it("saves accepted metrics exactly as sessions:get returns them", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await handlers.endSession({ clearTranscript: false, metrics: validMetrics });

    expect(warn).not.toHaveBeenCalled();
    const page = await handlers.listSessions({});
    const view = await handlers.getSession(page.sessions[0].id);
    expect(validateIpcResponse("sessions:get", view).ok).toBe(true);
    expect(view?.metrics).toEqual(validMetrics);
    expect(view?.hasReport).toBe(true);
  });
});
