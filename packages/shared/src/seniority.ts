import type { RoleLevel } from "./rubric";
import { wordBoundaryPattern } from "./text";

export type SeniorityBand =
  | "intern"
  | "fresher"
  | "junior"
  | "mid"
  | "senior"
  | "staff";

export type Seniority = {
  band: SeniorityBand;
  level: RoleLevel;
  title: string;
  yearsMin?: number;
  terms: string[];
};

const bandRank: Record<SeniorityBand, number> = {
  intern: 0,
  fresher: 1,
  junior: 2,
  mid: 3,
  senior: 4,
  staff: 5,
};

const bandTerms: Array<{ band: SeniorityBand; terms: string[] }> = [
  { band: "intern", terms: ["intern", "internship", "co-op", "coop", "placement"] },
  {
    band: "fresher",
    terms: [
      "fresher",
      "fresh graduate",
      "fresh grad",
      "graduate",
      "campus hire",
      "new graduate",
      "0 years",
      "no experience",
    ],
  },
  {
    band: "junior",
    terms: ["junior", "jr", "entry level", "entry-level", "associate", "trainee"],
  },
  {
    band: "mid",
    terms: ["mid level", "mid-level", "intermediate", "midweight", "ii"],
  },
  {
    band: "senior",
    terms: ["senior", "sr", "iii", "experienced"],
  },
  {
    band: "staff",
    terms: [
      "staff",
      "principal",
      "distinguished",
      "fellow",
      "architect",
      "director",
      "head of",
      "vp",
    ],
  },
];

/**
 * "Lead" is a staff word in a title but a plain verb in a body: "you will lead
 * design reviews" describes the work, not the level. Matching it in the body
 * would classify a mid-level role as staff, so it is only recognised in the
 * title, where "Tech Lead" and "Team Lead" do mean the level.
 */
const titleOnlyStaffTerms = ["lead"];

/** Years of experience asked for, mapped onto a band when no term matched. */
function bandForYears(years: number): SeniorityBand {
  if (years <= 0) {
    return "fresher";
  }
  if (years <= 2) {
    return "junior";
  }
  if (years <= 5) {
    return "mid";
  }
  if (years <= 9) {
    return "senior";
  }
  return "staff";
}

export const seniorityBands: SeniorityBand[] = [
  "intern",
  "fresher",
  "junior",
  "mid",
  "senior",
  "staff",
];

export function isSeniorityBand(value: unknown): value is SeniorityBand {
  return (
    typeof value === "string" && seniorityBands.includes(value as SeniorityBand)
  );
}

export function bandToLevel(band: SeniorityBand): RoleLevel {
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
  }
}

export function compareBands(left: SeniorityBand, right: SeniorityBand): number {
  return bandRank[left] - bandRank[right];
}

const termPattern = wordBoundaryPattern;

function matches(text: string, term: string): boolean {
  return termPattern(term).test(text);
}

const yearsPattern = /(?<![.\d])(\d{1,2})\s*\+?\s*(?:-\s*\d{1,2}\s*)?years?/iu;

export function detectSeniorityInText(text: string): {
  band: SeniorityBand;
  terms: string[];
} {
  let best: { band: SeniorityBand; terms: string[] } = { band: "mid", terms: [] };
  for (const candidate of bandTerms) {
    const found = candidate.terms.filter((term) => matches(text, term));
    if (found.length === 0) {
      continue;
    }
    if (
      best.terms.length === 0 ||
      bandRank[candidate.band] > bandRank[best.band]
    ) {
      best = { band: candidate.band, terms: found };
    }
  }
  return best;
}

/**
 * Seniority decides how deep the interview goes. The title wins over the body,
 * because a posting that says "Senior" in the title and mentions mentoring
 * juniors in the requirements is a senior role. When no word matches, the years
 * of experience asked for decide the band.
 */
export function detectSeniority(title: string, body = ""): Seniority {
  const fromTitle = detectSeniorityInText(title);
  const titleHasSignal = fromTitle.terms.length > 0;
  const detected = titleHasSignal ? fromTitle : detectSeniorityInText(body);
  const years = yearsPattern.exec(title) ?? yearsPattern.exec(body);

  let band = detected.band;
  let terms = detected.terms;

  // A staff word that only counts in a title is checked against the title, so
  // "Tech Lead" is staff while "you will lead design reviews" in the body is
  // not read as a level at all.
  if (!titleHasSignal) {
    const titleOnly = titleOnlyStaffTerms.filter((term) => matches(title, term));
    if (titleOnly.length > 0) {
      band = "staff";
      terms = titleOnly;
    }
  }

  if (terms.length === 0 && years) {
    band = bandForYears(clampYears(Number(years[1])));
  } else if (
    years &&
    !titleHasSignal &&
    bandRank[band] > bandRank[bandForYears(clampYears(Number(years[1])))]
  ) {
    // The title said nothing, so the only signal for the level came from the
    // body's wording. An explicit "3 years of experience" is a stronger
    // statement of the level than an incidental verb, so it wins when it asks
    // for less.
    band = bandForYears(clampYears(Number(years[1])));
  }

  return {
    band,
    level: bandToLevel(band),
    title: title.trim(),
    ...(years ? { yearsMin: clampYears(Number(years[1])) } : {}),
    terms,
  };
}

/** The rubric schema allows 0 to 60 years, so a posting's number is clamped. */
function clampYears(years: number): number {
  if (!Number.isFinite(years)) {
    return 0;
  }
  return Math.min(60, Math.max(0, Math.trunc(years)));
}