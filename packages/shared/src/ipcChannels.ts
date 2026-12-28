/**
 * Every IPC channel the desktop app uses, in one place.
 *
 * The preload script and the main process both import this object, so a
 * channel rename cannot leave one side pointing at a name the other side no
 * longer registers. The renderer never sees these strings directly; it talks
 * to `window.openChakra`.
 */
export const IPC_CHANNELS = {
  voice: {
    listModels: "voice:list-models",
    detectStack: "voice:detect-stack",
    workspace: "voice:workspace",
    micAccess: "voice:mic-access",
    liveSession: "voice:live-session",
    benchmark: "voice:benchmark",
    benchmarkAll: "voice:benchmark-all",
    repeatQuestion: "voice:repeat",
    start: "voice:start",
    submit: "voice:submit",
    submitText: "voice:submit-text",
    requestEnd: "voice:request-end",
    end: "voice:end",
  },
  duplex: {
    available: "duplex:available",
    start: "duplex:start",
    frame: "duplex:frame",
    subscribeOutput: "duplex:subscribe-output",
    ackOutput: "duplex:ack-output",
    interrupt: "duplex:interrupt",
    resume: "duplex:resume",
    close: "duplex:close",
  },
  models: {
    listModelAssets: "models:assets",
    downloadModel: "models:download",
    removeModel: "models:remove",
  },
  rubric: {
    classify: "rubric:classify",
    extract: "rubric:extract",
    extractCancel: "rubric:extract-cancel",
    list: "rubric:list",
    get: "rubric:get",
    save: "rubric:save",
    approve: "rubric:approve",
  },
  sessions: {
    list: "sessions:list",
    get: "sessions:get",
    rescore: "sessions:rescore",
    delete: "sessions:delete",
  },
  report: {
    save: "report:save",
  },
  storage: {
    usage: "storage:usage",
    purge: "storage:purge",
  },
  support: {
    human: "support:human",
    memory: "support:memory",
    power: "support:power",
    version: "support:version",
    diagnostics: "support:diagnostics",
  },
  jd: {
    read: "jd:read",
  },
  providers: {
    list: "providers:list",
    keychain: "providers:keychain",
    save: "providers:save",
    remove: "providers:remove",
    test: "providers:test",
    probe: "providers:probe",
  },
} as const;

/** Main-to-renderer event channels are paired with preload subscriptions, not ipcMain.handle. */
export const IPC_EVENT_CHANNELS = {
  extractionProgress: "rubric:extract-progress",
  modelDownloadProgress: "models:download-progress",
  deepLinkOpenSession: "deep-link:open-session",
  duplexEvent: "duplex:event",
} as const;

/** The flat union of every channel string, for registries and tests. */
export const IPC_CHANNEL_VALUES: readonly string[] = [
  ...Object.values(IPC_CHANNELS.voice),
  ...Object.values(IPC_CHANNELS.duplex),
  ...Object.values(IPC_CHANNELS.models),
  ...Object.values(IPC_CHANNELS.rubric),
  ...Object.values(IPC_CHANNELS.sessions),
  ...Object.values(IPC_CHANNELS.report),
  ...Object.values(IPC_CHANNELS.storage),
  ...Object.values(IPC_CHANNELS.support),
  ...Object.values(IPC_CHANNELS.jd),
  ...Object.values(IPC_CHANNELS.providers),
];

export const IPC_EVENT_CHANNEL_VALUES: readonly string[] = Object.values(
  IPC_EVENT_CHANNELS,
);

/**
 * The literal type of one channel, used with `satisfies` so a hand-written
 * channel string cannot drift from this manifest at compile time.
 */
export type IpcChannel<
  Group extends keyof typeof IPC_CHANNELS,
  Name extends keyof (typeof IPC_CHANNELS)[Group],
> = (typeof IPC_CHANNELS)[Group][Name];

export type IpcEventChannel =
  (typeof IPC_EVENT_CHANNELS)[keyof typeof IPC_EVENT_CHANNELS];
