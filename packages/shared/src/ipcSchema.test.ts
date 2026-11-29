import { describe, expect, it } from "vitest";
import { IPC_CHANNEL_VALUES } from "./ipcChannels";
import {
  exampleIpcRequest,
  exampleIpcResponse,
  ipcContracts,
  validateIpcRequest,
  validateIpcResponse,
} from "./ipcSchema";

function requestErrors(channel: string, args: unknown[]): string[] {
  const result = validateIpcRequest(channel, args);
  return result.ok ? [] : result.errors;
}

function responseErrors(channel: string, value: unknown): string[] {
  const result = validateIpcResponse(channel, value);
  return result.ok ? [] : result.errors;
}

describe("IPC schema coverage", () => {
  it("declares a request and response contract for every channel", () => {
    expect(Object.keys(ipcContracts).sort()).toEqual(
      [...IPC_CHANNEL_VALUES].sort(),
    );
    for (const [channel, contract] of Object.entries(ipcContracts)) {
      expect(contract.request, channel).toBeDefined();
      expect(contract.response, channel).toBeDefined();
    }
  });

  it("has a valid example request and response for every channel", () => {
    for (const channel of IPC_CHANNEL_VALUES) {
      expect(
        requestErrors(channel, exampleIpcRequest(channel)),
        `${channel} request example`,
      ).toEqual([]);
      expect(
        responseErrors(channel, exampleIpcResponse(channel)),
        `${channel} response example`,
      ).toEqual([]);
    }
  });
});

describe("validateIpcRequest", () => {
  it("rejects a missing, extra, or wrong-typed argument", () => {
    expect(requestErrors("voice:start", [])).not.toEqual([]);
    expect(requestErrors("voice:start", ["model", 42])).not.toEqual([]);
    expect(
      requestErrors("voice:start", [
        "model",
        undefined,
        undefined,
        undefined,
        "brief",
        "extra",
      ]),
    ).not.toEqual([]);
    expect(
      requestErrors("voice:start", ["model", undefined, undefined, "brain"]),
    ).toEqual([]);
    expect(
      requestErrors("voice:start", [
        "model",
        undefined,
        undefined,
        "brain",
        "Payments migration",
      ]),
    ).toEqual([]);
    // A cloud brain can start without a local model, so the first argument may
    // be empty; the session rejects empty when no provider is selected.
    expect(
      requestErrors("voice:start", ["", undefined, undefined, "brain"]),
    ).toEqual([]);
  });

  it("rejects an unknown field on a closed object", () => {
    expect(
      requestErrors("sessions:list", [{ limit: 10, extra: true }]),
    ).toEqual([expect.stringContaining("$args[0].extra is not allowed")]);
  });

  it("enforces numeric bounds", () => {
    expect(requestErrors("sessions:list", [{ limit: 0 }])).not.toEqual([]);
    expect(requestErrors("sessions:list", [{ offset: -1 }])).not.toEqual([]);
  });

  it("rejects a save without the rubric or sources", () => {
    expect(requestErrors("rubric:save", [{ name: "Role" }])).not.toEqual([]);
  });

  it("rejects a provider save without a profile", () => {
    expect(requestErrors("providers:save", [{}])).not.toEqual([]);
  });

  it("rejects an unknown answer mode on voice:start", () => {
    expect(
      requestErrors("voice:start", [
        "model",
        undefined,
        undefined,
        undefined,
        undefined,
        "shout",
      ]),
    ).not.toEqual([]);
    expect(
      requestErrors("voice:start", [
        "model",
        undefined,
        undefined,
        undefined,
        undefined,
        "text",
      ]),
    ).toEqual([]);
    // The argument is optional: a caller that predates it keeps working as
    // voice, which is the default.
    expect(
      requestErrors("voice:start", ["model", undefined, undefined, undefined]),
    ).toEqual([]);
  });

  it("rejects an unknown channel", () => {
    expect(requestErrors("voice:not-a-channel", [])).toEqual([
      'unknown IPC channel "voice:not-a-channel"',
    ]);
  });
});

describe("validateIpcResponse", () => {
  it("accepts the documented response and rejects a wrong shape", () => {
    expect(responseErrors("voice:list-models", [])).toEqual([]);
    expect(responseErrors("voice:list-models", "not-an-array")).not.toEqual([]);
  });

  it("rejects a wrong pagination field", () => {
    expect(
      responseErrors("sessions:list", {
        sessions: [],
        total: 0,
        nextOffset: "more",
      }),
    ).not.toEqual([]);
  });

  it("accepts undefined for a void response", () => {
    expect(responseErrors("voice:end", undefined)).toEqual([]);
  });
});
