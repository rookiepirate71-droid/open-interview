import { describe, expect, it } from "vitest";
import { requireObject, validateSaveRubricInput } from "./validation";

const valid = {
  name: "Backend engineer",
  rubric: { $id: "rubric.v1" },
  sources: [
    {
      competencyId: "api-design",
      spanText: "Build APIs",
      inferred: false,
    },
  ],
};

describe("requireObject", () => {
  it("rejects arrays", () => {
    expect(() => requireObject([], "bad object")).toThrow("bad object");
  });

  it("rejects null", () => {
    expect(() => requireObject(null, "bad object")).toThrow("bad object");
  });

  it("accepts a plain object", () => {
    expect(requireObject({ a: 1 }, "bad object")).toEqual({ a: 1 });
  });
});

describe("validateSaveRubricInput", () => {
  it("accepts a valid input", () => {
    expect(validateSaveRubricInput(valid)).toMatchObject({
      name: "Backend engineer",
    });
  });

  it("rejects a missing rubric", () => {
    expect(() =>
      validateSaveRubricInput({ ...valid, rubric: undefined }),
    ).toThrow("That rubric is not valid");
  });

  it("rejects missing sources", () => {
    expect(() =>
      validateSaveRubricInput({ ...valid, sources: undefined }),
    ).toThrow("That rubric is not valid");
  });

  it("rejects a malformed source record", () => {
    expect(() =>
      validateSaveRubricInput({ ...valid, sources: [{}] }),
    ).toThrow("source records");
  });

  it("rejects an empty version id", () => {
    expect(() =>
      validateSaveRubricInput({ ...valid, versionId: "  " }),
    ).toThrow("rubric reference");
  });

  it("rejects a malformed selection", () => {
    expect(() =>
      validateSaveRubricInput({
        ...valid,
        selection: { profile: {}, confidence: Number.NaN },
      }),
    ).toThrow("That rubric is not valid");
  });

  it("accepts a valid selection", () => {
    expect(
      validateSaveRubricInput({
        ...valid,
        selection: { profile: { id: "backend" }, confidence: 0.9 },
      }),
    ).toBeDefined();
  });
});
