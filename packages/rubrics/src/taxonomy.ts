type TaxonomyEntry = {
  id: string;
  name: string;
  aliases: string[];
};

const competencyTaxonomy: TaxonomyEntry[] = [
  {
    id: "problem-solving",
    name: "Problem solving",
    aliases: ["problem solving", "structured problem solving", "analytical thinking"],
  },
  {
    id: "ambiguity",
    name: "Working through ambiguity",
    aliases: ["ambiguity", "ambiguous requirements", "working with ambiguity"],
  },
  {
    id: "ownership",
    name: "Ownership",
    aliases: ["ownership", "end to end ownership", "accountability"],
  },
  {
    id: "communication",
    name: "Communication",
    aliases: ["communication", "written communication", "clear communication"],
  },
  {
    id: "customer-communication",
    name: "Customer communication",
    aliases: [
      "customer communication",
      "customer facing communication",
      "stakeholder communication",
      "explaining to customers",
    ],
  },
  {
    id: "collaboration",
    name: "Collaboration",
    aliases: ["collaboration", "teamwork", "cross functional work"],
  },
  {
    id: "mentoring",
    name: "Mentoring and growth",
    aliases: ["mentoring", "coaching", "growing other engineers"],
  },
  {
    id: "code-quality",
    name: "Code quality",
    aliases: ["code quality", "code review", "readability", "maintainability"],
  },
  {
    id: "testing",
    name: "Testing",
    aliases: ["testing", "test strategy", "unit testing", "test coverage"],
  },
  {
    id: "debugging",
    name: "Debugging",
    aliases: ["debugging", "troubleshooting", "root cause analysis", "incident debugging"],
  },
  {
    id: "integration",
    name: "Integration and debugging",
    aliases: [
      "integration",
      "integrations",
      "integration and debugging",
      "third party integrations",
    ],
  },
  {
    id: "api-design",
    name: "API design",
    aliases: [
      "api design",
      "rest api",
      "rest api design",
      "api architecture",
      "api development",
      "api versioning",
      "interface design",
    ],
  },
  {
    id: "data-modeling",
    name: "Data modelling",
    aliases: ["data modelling", "data modeling", "schema design", "database design"],
  },
  {
    id: "system-design",
    name: "System design",
    aliases: ["system design", "distributed systems", "architecture", "scalability"],
  },
  {
    id: "data-pipelines",
    name: "Data pipelines",
    aliases: ["data pipelines", "etl", "pipelines", "orchestration", "data engineering"],
  },
  {
    id: "sql",
    name: "SQL",
    aliases: ["sql", "query optimisation", "query optimization"],
  },
  {
    id: "reliability",
    name: "Reliability",
    aliases: ["reliability", "availability", "fault tolerance", "failure handling"],
  },
  {
    id: "incident-response",
    name: "Incident response",
    aliases: ["incident response", "on call", "on-call", "incident management"],
  },
  {
    id: "observability",
    name: "Observability",
    aliases: ["observability", "monitoring", "logging", "alerting"],
  },
  {
    id: "infrastructure",
    name: "Infrastructure as code",
    aliases: ["infrastructure as code", "iac", "provisioning", "infrastructure"],
  },
  {
    id: "ci-cd",
    name: "CI/CD",
    aliases: ["ci cd", "ci/cd", "continuous integration", "build pipelines", "deployment"],
  },
  {
    id: "security",
    name: "Security",
    aliases: ["security", "application security", "authentication", "authorisation"],
  },
  {
    id: "performance",
    name: "Performance",
    aliases: ["performance", "performance tuning", "latency", "optimisation"],
  },
  {
    id: "frontend",
    name: "Frontend engineering",
    aliases: ["frontend", "front end", "ui engineering", "react"],
  },
  {
    id: "accessibility",
    name: "Accessibility",
    aliases: ["accessibility", "a11y", "wcag", "screen reader support"],
  },
  {
    id: "design-systems",
    name: "Design systems",
    aliases: ["design systems", "design system", "component libraries"],
  },
  {
    id: "prototyping-speed",
    name: "Prototyping speed",
    aliases: ["prototyping", "rapid prototyping", "shipping quickly", "speed"],
  },
  {
    id: "ml-fundamentals",
    name: "ML fundamentals",
    aliases: ["ml fundamentals", "machine learning", "model training", "deep learning"],
  },
  {
    id: "experimentation",
    name: "Experiment and evaluation design",
    aliases: ["evaluation design", "experimentation", "model evaluation", "offline evaluation"],
  },
  {
    id: "productionization",
    name: "Model productionization",
    aliases: ["mlops", "model deployment", "productionization", "serving models"],
  },
  {
    id: "product-thinking",
    name: "Product thinking",
    aliases: ["product thinking", "product ownership", "user empathy"],
  },
];

const fillerWords = new Set([
  "and",
  "or",
  "the",
  "a",
  "an",
  "of",
  "for",
  "in",
  "to",
  "with",
  "other",
  "across",
]);

function normalizeCompetencyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function competencyIdFromName(name: string): string {
  return normalizeCompetencyName(name)
    .split(" ")
    .filter((word) => word.length > 0 && !fillerWords.has(word))
    .join("-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
}

function nameTokens(name: string): string[] {
  return normalizeCompetencyName(name)
    .split(" ")
    .filter((word) => word.length > 0 && !fillerWords.has(word));
}

function slugFor(entry: TaxonomyEntry | string): string {
  return typeof entry === "string"
    ? competencyIdFromName(entry)
    : competencyIdFromName(entry.name) || entry.id;
}

/**
 * True when one token list is a subset of the other. Used only to map a name
 * onto a taxonomy entry, where "Automated testing" should resolve to the
 * "testing" entry.
 */
function tokensOverlap(left: string[], right: string[]): boolean {
  if (left.length === 0 || right.length === 0) {
    return false;
  }
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  return shorter.every((token) => longer.includes(token));
}

/**
 * True when two names are the same competency. The token SETS must be equal:
 * "Debugging" and "Integration and debugging" are separate taxonomy entries, so
 * a subset test would silently drop one of them before the reviewer ever saw
 * it. Word order does not matter, because a posting may write either way.
 */
function tokensEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const counts = new Map<string, number>();
  for (const token of left) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  for (const token of right) {
    const remaining = (counts.get(token) ?? 0) - 1;
    if (remaining < 0) {
      return false;
    }
    counts.set(token, remaining);
  }
  return true;
}

export function mapToTaxonomy(name: string): TaxonomyEntry | undefined {
  const exact = exactTaxonomyMatch(name);
  if (exact) {
    return exact;
  }

  const tokens = nameTokens(name);
  return competencyTaxonomy.find((entry) => {
    const candidates = [entry.name, entry.id, ...entry.aliases];
    return candidates.some((candidate) => tokensOverlap(tokens, nameTokens(candidate)));
  });
}

/**
 * Exact taxonomy match only: id, canonical slug, or an explicit alias slug.
 * This is the safe key for merging duplicates after mapping, because it does
 * not collapse a broader name like "Automated testing" into "Testing".
 */
function exactTaxonomyMatch(name: string): TaxonomyEntry | undefined {
  const normalized = normalizeCompetencyName(name);
  if (!normalized) {
    return undefined;
  }

  const slug = competencyIdFromName(name);
  return competencyTaxonomy.find(
    (entry) =>
      entry.id === slug ||
      slugFor(entry) === slug ||
      entry.aliases.some((alias) => slugFor(alias) === slug),
  );
}

export function mapToTaxonomyExact(name: string): TaxonomyEntry | undefined {
  return exactTaxonomyMatch(name);
}

/**
 * Merges names that resolve to the same taxonomy entry after mapping. The
 * near-duplicate pass runs before mapping, so "System design" and "Distributed
 * systems" survive it and then become two "System design" competencies. This
 * pass closes that gap without collapsing fuzzy names that the taxonomy keeps
 * separate.
 */
export function mergeTaxonomyDuplicates<T extends { name: string }>(items: T[]): {
  merged: T[];
  duplicates: Array<{ name: string; into: string }>;
} {
  const merged: T[] = [];
  const duplicates: Array<{ name: string; into: string }> = [];
  const seen = new Map<string, string>();

  for (const item of items) {
    const taxonomy = exactTaxonomyMatch(item.name);
    const key = taxonomy
      ? `taxonomy:${taxonomy.id}`
      : `name:${normalizeCompetencyName(item.name)}`;
    const into = seen.get(key);
    if (into) {
      duplicates.push({ name: item.name, into });
      continue;
    }
    seen.set(key, taxonomy?.name ?? item.name);
    merged.push(item);
  }

  return { merged, duplicates };
}

export function mergeNearDuplicates<T extends { name: string }>(items: T[]): {
  merged: T[];
  duplicates: Array<{ name: string; into: string }>;
} {
  const merged: T[] = [];
  const duplicates: Array<{ name: string; into: string }> = [];

  for (const item of items) {
    const tokens = nameTokens(item.name);
    const existing = merged.find((candidate) => {
      const candidateTokens = nameTokens(candidate.name);
      return (
        normalizeCompetencyName(candidate.name) === normalizeCompetencyName(item.name) ||
        tokensEqual(tokens, candidateTokens)
      );
    });
    if (existing) {
      duplicates.push({ name: item.name, into: existing.name });
      continue;
    }
    merged.push(item);
  }

  return { merged, duplicates };
}