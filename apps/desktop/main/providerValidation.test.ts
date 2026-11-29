import { describe, expect, it } from "vitest";
import { maxKeyCharacters, validateKey, validateProviderProfile } from "./providerValidation";

function validProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "groq-main",
    family: "openai-compat",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    capabilities: { llm: true, structuredOutput: "schema", streaming: true },
    models: { interviewer: "llama-3.3-70b", evaluator: "llama-3.3-70b" },
    dataLeavesDevice: true,
    ...overrides,
  };
}

describe("validateProviderProfile", () => {
  it("accepts a well-formed cloud provider", () => {
    const profile = validateProviderProfile(validProfile());

    expect(profile.id).toBe("groq-main");
    expect(profile.family).toBe("openai-compat");
    expect(profile.dataLeavesDevice).toBe(true);
    expect(profile.models.interviewer).toBe("llama-3.3-70b");
  });

  it("defaults the label to the id when none is given", () => {
    const { label: _label, ...rest } = validProfile();

    expect(validateProviderProfile(rest).label).toBe("groq-main");
  });

  it("accepts a loopback local backend over http", () => {
    const profile = validateProviderProfile(
      validProfile({
        baseUrl: "http://127.0.0.1:11434",
        family: "ollama",
        dataLeavesDevice: false,
      }),
    );

    expect(profile.baseUrl).toBe("http://127.0.0.1:11434/");
  });

  it("rejects a non-loopback provider that would send a key over http", () => {
    expect(() =>
      validateProviderProfile(validProfile({ baseUrl: "http://api.example.com/v1" })),
    ).toThrow(/https/);
  });

  it("rejects a URL with embedded credentials", () => {
    expect(() =>
      validateProviderProfile(
        validProfile({ baseUrl: "https://user:pass@api.groq.com/openai/v1" }),
      ),
    ).toThrow(/username or password/);
  });

  it("rejects an unknown family", () => {
    expect(() => validateProviderProfile(validProfile({ family: "carrier-pigeon" }))).toThrow(
      /family must be one of/,
    );
  });

  it("rejects an id that is not a safe slug", () => {
    for (const id of ["Groq Main", "../escape", "", "a".repeat(65)]) {
      expect(() => validateProviderProfile(validProfile({ id }))).toThrow(/id must use/);
    }
  });

  it("rejects an unknown structuredOutput mode", () => {
    expect(() =>
      validateProviderProfile(
        validProfile({ capabilities: { llm: true, structuredOutput: "telepathy", streaming: true } }),
      ),
    ).toThrow(/structuredOutput must be one of/);
  });

  it("rejects a capability flag that is not a boolean", () => {
    expect(() =>
      validateProviderProfile(
        validProfile({
          capabilities: { llm: "yes", structuredOutput: "schema", streaming: true },
        }),
      ),
    ).toThrow(/llm must be true or false/);
  });

  it("rejects an over-long model name, so a profile cannot flood the store", () => {
    expect(() =>
      validateProviderProfile(
        validProfile({ models: { interviewer: "m".repeat(201) } }),
      ),
    ).toThrow(/interviewer model/);
  });

  it("rejects a missing dataLeavesDevice flag, because the UI must be able to say where data goes", () => {
    const { dataLeavesDevice: _flag, ...rest } = validProfile();

    expect(() => validateProviderProfile(rest)).toThrow(/dataLeavesDevice/);
  });

  it("rejects anything that is not an object", () => {
    for (const input of [null, "provider", 42, []]) {
      expect(() => validateProviderProfile(input)).toThrow(/must be an object/);
    }
  });

  it("never carries a key on the profile it returns", () => {
    // A key must only ever reach the keychain, never the stored profile.
    const profile = validateProviderProfile(
      validProfile({ keyRef: "/etc/passwd", key: "sk-secret" }),
    ) as Record<string, unknown>;

    expect(profile.keyRef).toBeUndefined();
    expect(profile.key).toBeUndefined();
  });
});

describe("validateKey", () => {
  it("treats an absent or blank key as no key", () => {
    expect(validateKey(undefined)).toBeUndefined();
    expect(validateKey(null)).toBeUndefined();
    expect(validateKey("   ")).toBeUndefined();
  });

  it("trims a real key", () => {
    expect(validateKey("  sk-abc  ")).toBe("sk-abc");
  });

  it("refuses a key longer than the cap", () => {
    expect(() => validateKey("k".repeat(maxKeyCharacters + 1))).toThrow(/at most/);
  });

  it("refuses a key that is not text", () => {
    expect(() => validateKey({ key: "sk-abc" })).toThrow(/must be text/);
  });
});
