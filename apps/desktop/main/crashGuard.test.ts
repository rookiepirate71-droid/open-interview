import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  crashRelaunchEnv,
  installMainProcessCrashGuard,
  shouldRelaunch,
} from "./crashGuard";

describe("main process crash guard", () => {
  it("relaunches once, then stops", () => {
    const emitter = new EventEmitter();
    const env: NodeJS.ProcessEnv = {};
    const relaunch = vi.fn();
    const exit = vi.fn();
    const showError = vi.fn();
    const log = vi.fn();
    installMainProcessCrashGuard({
      processLike: emitter,
      env,
      relaunch,
      exit,
      showError,
      log,
    });

    emitter.emit("uncaughtException", new Error("boom"));
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(env[crashRelaunchEnv]).toBe("1");
    expect(exit).toHaveBeenCalledWith(0);

    // A second fatal event in the same process is ignored; the process is
    // already exiting and the relaunched instance gets its own guard.
    emitter.emit("uncaughtException", new Error("again"));
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("logs an unhandled rejection without relaunching", () => {
    const emitter = new EventEmitter();
    const relaunch = vi.fn();
    const log = vi.fn();
    installMainProcessCrashGuard({
      processLike: emitter,
      env: {},
      relaunch,
      exit: vi.fn(),
      showError: vi.fn(),
      log,
    });

    emitter.emit("unhandledRejection", new Error("async"));
    expect(relaunch).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("async"));
  });

  it("reports the relaunch decision", () => {
    expect(shouldRelaunch(false)).toBe(true);
    expect(shouldRelaunch(true)).toBe(false);
  });
});
