/**
 * Last-resort main-process crash handling. A separate supervisor process is
 * not shipped; this guard relaunches once after an uncaught exception and
 * refuses to relaunch a second time, so a persistent startup fault shows an
 * error instead of a crash loop.
 */
export const crashRelaunchEnv = "OPEN_INTERVIEW_CRASH_RELAUNCHED";

export function shouldRelaunch(alreadyRelaunched: boolean): boolean {
  return !alreadyRelaunched;
}

type ProcessLike = {
  on(event: "uncaughtException", listener: (error: Error) => void): void;
  on(event: "unhandledRejection", listener: (reason: unknown) => void): void;
};

export function installMainProcessCrashGuard({
  processLike = process,
  env = process.env,
  relaunch,
  exit,
  showError,
  log,
}: {
  processLike?: ProcessLike;
  env?: NodeJS.ProcessEnv;
  relaunch(): void;
  exit(code: number): void;
  showError(message: string): void;
  log(message: string): void;
}): void {
  let handling = false;

  const fatal = (error: Error): void => {
    if (handling) return;
    handling = true;
    const message = error.stack ?? error.message;
    log(`main process crashed: ${message}`);
    showError(message);
    if (!shouldRelaunch(env[crashRelaunchEnv] === "1")) {
      exit(1);
      return;
    }
    env[crashRelaunchEnv] = "1";
    relaunch();
    exit(0);
  };

  processLike.on("uncaughtException", fatal);
  processLike.on("unhandledRejection", (reason) => {
    log(
      `unhandled rejection: ${
        reason instanceof Error ? reason.stack ?? reason.message : String(reason)
      }`,
    );
  });
}
