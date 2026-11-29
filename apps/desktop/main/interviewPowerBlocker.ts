export type PowerSaveBlockerLike = {
  start(type: "prevent-display-sleep"): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
};

/**
 * Keep the machine awake for the live interview. Starting twice is a no-op and
 * stopping twice is safe, so a recovered session or a double end cannot leak a
 * blocker.
 */
export function createInterviewPowerBlocker(api: PowerSaveBlockerLike) {
  let id: number | undefined;

  return {
    start(): void {
      if (id !== undefined && api.isStarted(id)) {
        return;
      }
      id = api.start("prevent-display-sleep");
    },
    stop(): void {
      if (id === undefined) {
        return;
      }
      api.stop(id);
      id = undefined;
    },
  };
}
