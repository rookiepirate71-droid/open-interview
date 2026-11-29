import type { SaveRubricInput } from "../../../../packages/shared/src/desktopApi";

export function requireObject(
  value: unknown,
  message: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(message);
  }
  return value as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSourceRecord(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.competencyId === "string" &&
    value.competencyId.trim().length > 0 &&
    typeof value.spanText === "string" &&
    typeof value.inferred === "boolean" &&
    (value.startOffset === undefined ||
      (typeof value.startOffset === "number" &&
        Number.isInteger(value.startOffset) &&
        value.startOffset >= 0)) &&
    (value.endOffset === undefined ||
      (typeof value.endOffset === "number" &&
        Number.isInteger(value.endOffset) &&
        value.endOffset >= 0 &&
        (value.startOffset === undefined ||
          value.endOffset >= value.startOffset)))
  );
}

export function validateSaveRubricInput(value: unknown): SaveRubricInput {
  const body = requireObject(value, "That rubric is not valid");

  if (typeof body.name !== "string" || body.name.trim().length === 0) {
    throw new Error("That rubric is not valid: a name is required");
  }
  if (!isRecord(body.rubric)) {
    throw new Error("That rubric is not valid");
  }
  if (!Array.isArray(body.sources) || !body.sources.every(isSourceRecord)) {
    throw new Error("That rubric is not valid: sources must be source records");
  }
  if (
    body.versionId !== undefined &&
    (typeof body.versionId !== "string" || body.versionId.trim().length === 0)
  ) {
    throw new Error("That rubric reference is not valid");
  }
  if (body.sourceText !== undefined && typeof body.sourceText !== "string") {
    throw new Error("That rubric is not valid");
  }
  if (body.selection !== undefined) {
    if (
      !isRecord(body.selection) ||
      !isRecord(body.selection.profile) ||
      typeof body.selection.confidence !== "number" ||
      !Number.isFinite(body.selection.confidence)
    ) {
      throw new Error("That rubric is not valid");
    }
    if (
      body.selection.overridden !== undefined &&
      typeof body.selection.overridden !== "boolean"
    ) {
      throw new Error("That rubric is not valid");
    }
  }

  return body as unknown as SaveRubricInput;
}
