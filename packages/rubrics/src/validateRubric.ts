const levels = ["junior", "mid", "senior", "staff"];
const scoreLevels = ["1", "2", "3", "4", "5"];
const seniorityBands = [
  "intern",
  "fresher",
  "junior",
  "mid",
  "senior",
  "staff",
];
const idPattern = /^[a-z0-9-]+$/;

/**
 * Rubric text is quoted into prompts and spoken aloud, so every field is
 * length-capped and kept to a single line. This bounds the prompt and stops a
 * pasted posting from smuggling instructions through a long field.
 */
const fieldLimits = {
  name: 80,
  role: 120,
  signal: 200,
  question: 300,
  anchor: 300,
  redFlag: 200,
  sourceSpan: 400,
};

/**
 * Field text is quoted into a prompt between angle-bracket markers, so a
 * closing tag in it is rejected rather than stripped: the provider also strips
 * angle brackets, and a rubric that needs that is not one to trust.
 */
function exceedsLimit(value: string, limit: number): boolean {
  return value.length > limit || /[\r\n]/.test(value) || value.includes("</");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function recordString(record: Record<string, unknown>, key: string): string {
  return isNonEmptyString(record[key]) ? record[key].trim() : "";
}

function validateCompetency(
  competency: unknown,
  index: number,
  seenIds: Set<string>,
  errors: string[],
): void {
  const path = `competencies[${index}]`;
  if (!isRecord(competency)) {
    errors.push(`${path} must be an object`);
    return;
  }

  if (typeof competency.id !== "string" || !idPattern.test(competency.id)) {
    errors.push(`${path}.id must use lowercase letters, digits or hyphens`);
  } else if (seenIds.has(competency.id)) {
    errors.push(`${path}.id is a duplicate of another competency`);
  } else {
    seenIds.add(competency.id);
  }

  if (!isNonEmptyString(competency.name)) {
    errors.push(`${path}.name must be a non-empty string`);
  } else if (exceedsLimit(competency.name, fieldLimits.name)) {
    errors.push(
      `${path}.name must be at most ${fieldLimits.name} characters on one line`,
    );
  }

  const weight = competency.weight;
  // Number.isFinite, not a range check: NaN fails every comparison, so `weight <
  // 0` and `weight > 100` are both false for it and a NaN weight would pass.
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 100) {
    errors.push(`${path}.weight must be a number from 0 to 100`);
  }

  const signals = competency.signals;
  if (
    !Array.isArray(signals) ||
    signals.length < 3 ||
    signals.length > 5 ||
    !signals.every(isNonEmptyString)
  ) {
    errors.push(`${path}.signals must contain 3 to 5 non-empty entries`);
  } else if (signals.some((signal) => exceedsLimit(signal, fieldLimits.signal))) {
    errors.push(
      `${path}.signals entries must be at most ${fieldLimits.signal} characters on one line`,
    );
  }

  const questions = competency.questions;
  if (
    !Array.isArray(questions) ||
    questions.length < 2 ||
    questions.length > 3 ||
    !questions.every((question) => isRecord(question) && isNonEmptyString(question.text))
  ) {
    errors.push(`${path}.questions must contain 2 to 3 questions with text`);
  } else if (
    questions.some((question) =>
      exceedsLimit((question as { text: string }).text, fieldLimits.question),
    )
  ) {
    errors.push(
      `${path}.questions text must be at most ${fieldLimits.question} characters on one line`,
    );
  } else if (
    questions.some((question) => {
      const followups = (question as { followups?: unknown }).followups;
      return (
        followups !== undefined &&
        (!Array.isArray(followups) ||
          !followups.every(isNonEmptyString) ||
          followups.some((followup) =>
            exceedsLimit(followup, fieldLimits.question),
          ))
      );
    })
  ) {
    errors.push(
      `${path}.questions follow-ups must contain only non-empty strings of at most ${fieldLimits.question} characters on one line`,
    );
  }

  const anchors = competency.anchors;
  if (
    !isRecord(anchors) ||
    Object.keys(anchors).length !== scoreLevels.length ||
    !scoreLevels.every((level) => isNonEmptyString(anchors[level]))
  ) {
    errors.push(`${path}.anchors must describe exactly scores 1 to 5`);
  } else {
    const anchorTexts = scoreLevels.map((level) => recordString(anchors, level));
    if (
      new Set(anchorTexts.map((text) => text.toLowerCase())).size !==
      scoreLevels.length
    ) {
      errors.push(`${path}.anchors must differ for each score from 1 to 5`);
    }
    if (anchorTexts.some((text) => exceedsLimit(text, fieldLimits.anchor))) {
      errors.push(
        `${path}.anchors must be at most ${fieldLimits.anchor} characters on one line`,
      );
    }
  }

  if (competency.required !== undefined && typeof competency.required !== "boolean") {
    errors.push(`${path}.required must be a boolean`);
  }

  if (competency.inferred !== undefined && typeof competency.inferred !== "boolean") {
    errors.push(`${path}.inferred must be a boolean`);
  }

  if (
    competency.source_span !== undefined &&
    !isNonEmptyString(competency.source_span)
  ) {
    errors.push(`${path}.source_span must be a non-empty string`);
  } else if (
    isNonEmptyString(competency.source_span) &&
    exceedsLimit(competency.source_span, fieldLimits.sourceSpan)
  ) {
    errors.push(
      `${path}.source_span must be at most ${fieldLimits.sourceSpan} characters`,
    );
  }

  if (
    competency.red_flags !== undefined &&
    (!Array.isArray(competency.red_flags) ||
      competency.red_flags.length > 3 ||
      !competency.red_flags.every(isNonEmptyString))
  ) {
    errors.push(`${path}.red_flags must contain at most 3 non-empty strings`);
  } else if (
    Array.isArray(competency.red_flags) &&
    competency.red_flags.some((flag) => exceedsLimit(flag, fieldLimits.redFlag))
  ) {
    errors.push(
      `${path}.red_flags entries must be at most ${fieldLimits.redFlag} characters on one line`,
    );
  }
}

function validateSeniority(seniority: unknown, errors: string[]): void {
  if (!isRecord(seniority)) {
    errors.push("seniority must be an object");
    return;
  }
  if (
    typeof seniority.band !== "string" ||
    !seniorityBands.includes(seniority.band)
  ) {
    errors.push(
      `seniority.band must be one of ${seniorityBands.join(", ")}`,
    );
  }
  if (typeof seniority.level !== "string" || !levels.includes(seniority.level)) {
    errors.push("seniority.level must be junior, mid, senior or staff");
  }
  if (
    typeof seniority.band === "string" &&
    seniorityBands.includes(seniority.band) &&
    levels.includes(String(seniority.level)) &&
    bandForBand(seniority.band) !== seniority.level
  ) {
    errors.push(
      `seniority.level ${String(seniority.level)} does not match band ${seniority.band}`,
    );
  }
  if (
    seniority.terms !== undefined &&
    (!Array.isArray(seniority.terms) ||
      !seniority.terms.every(isNonEmptyString))
  ) {
    errors.push("seniority.terms must contain only non-empty strings");
  }
  if (
    seniority.yearsMin !== undefined &&
    (typeof seniority.yearsMin !== "number" ||
      !Number.isInteger(seniority.yearsMin) ||
      seniority.yearsMin < 0 ||
      seniority.yearsMin > 60)
  ) {
    errors.push("seniority.yearsMin must be a whole number from 0 to 60");
  }
}

function bandForBand(band: string): string {
  switch (band) {
    case "intern":
    case "fresher":
    case "junior":
      return "junior";
    case "mid":
      return "mid";
    case "senior":
      return "senior";
    case "staff":
      return "staff";
    default:
      return "";
  }
}

function validateProfile(profile: unknown, errors: string[]): void {
  if (!isRecord(profile)) {
    errors.push("profile must be an object");
    return;
  }

  if (typeof profile.id !== "string" || !idPattern.test(profile.id)) {
    errors.push("profile.id must use lowercase letters, digits or hyphens");
  }

  if (
    typeof profile.version !== "number" ||
    !Number.isInteger(profile.version) ||
    profile.version < 1
  ) {
    errors.push("profile.version must be an integer of 1 or more");
  }

  if (
    profile.confidence !== undefined &&
    (typeof profile.confidence !== "number" ||
      // NaN fails every comparison, so the range check alone would accept it.
      !Number.isFinite(profile.confidence) ||
      profile.confidence < 0 ||
      profile.confidence > 1)
  ) {
    errors.push("profile.confidence must be a number from 0 to 1");
  }

  if (
    profile.overridden !== undefined &&
    typeof profile.overridden !== "boolean"
  ) {
    errors.push("profile.overridden must be a boolean");
  }
}

export function validateRubric(input: unknown): string[] {
  if (!isRecord(input)) {
    return ["rubric must be an object"];
  }

  const errors: string[] = [];
  if (input.$id !== "rubric.v1") {
    errors.push('$id must be "rubric.v1"');
  }
  if (!isNonEmptyString(input.role)) {
    errors.push("role must be a non-empty string");
  } else if (exceedsLimit(input.role, fieldLimits.role)) {
    errors.push(
      `role must be at most ${fieldLimits.role} characters on one line`,
    );
  }
  if (typeof input.level !== "string" || !levels.includes(input.level)) {
    errors.push("level must be junior, mid, senior or staff");
  }

  const duration = input.duration_minutes;
  if (
    typeof duration !== "number" ||
    !Number.isInteger(duration) ||
    duration < 5 ||
    duration > 90
  ) {
    errors.push("duration_minutes must be an integer from 5 to 90");
  }

  if (input.profile !== undefined) {
    validateProfile(input.profile, errors);
  }

  if (input.seniority !== undefined) {
    validateSeniority(input.seniority, errors);
  }

  const competencies = Array.isArray(input.competencies) ? input.competencies : [];
  if (competencies.length < 1 || competencies.length > 8) {
    errors.push("competencies must contain 1 to 8 entries");
  }
  const seenIds = new Set<string>();
  competencies.forEach((competency, index) =>
    validateCompetency(competency, index, seenIds, errors),
  );

  const weights = competencies
    .map((competency) => (isRecord(competency) ? competency.weight : undefined))
    .filter((weight): weight is number => typeof weight === "number");
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (weights.length === competencies.length && Math.abs(total - 100) > 1e-9) {
    errors.push(`competency weights must total 100 (found ${total})`);
  }

  const rules = input.rules;
  if (!isRecord(rules)) {
    errors.push("rules must be an object");
    return errors;
  }

  const maxFollowups = rules.max_followups_per_competency;
  if (
    typeof maxFollowups !== "number" ||
    !Number.isInteger(maxFollowups) ||
    maxFollowups < 0 ||
    maxFollowups > 4
  ) {
    errors.push("rules.max_followups_per_competency must be an integer from 0 to 4");
  }

  const mustCover = rules.must_cover;
  const competencyIds = competencies
    .map((competency) => (isRecord(competency) ? competency.id : undefined))
    .filter((id): id is string => typeof id === "string");
  if (
    !Array.isArray(mustCover) ||
    !mustCover.every((id) => typeof id === "string" && competencyIds.includes(id))
  ) {
    errors.push("rules.must_cover must reference existing competency ids");
  }

  return errors;
}
