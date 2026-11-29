import { describe, expect, it } from "vitest";
import {
  mapToTaxonomy,
  mapToTaxonomyExact,
  mergeNearDuplicates,
  mergeTaxonomyDuplicates,
} from "./taxonomy";

describe("mergeNearDuplicates", () => {
  it("merges names that differ only in case or punctuation", () => {
    const result = mergeNearDuplicates([
      { name: "Debugging" },
      { name: "debugging" },
      { name: "System Design" },
      { name: "system design" },
    ]);

    expect(result.merged.map((entry) => entry.name)).toEqual([
      "Debugging",
      "System Design",
    ]);
    expect(result.duplicates).toHaveLength(2);
  });

  it("keeps competencies the taxonomy deliberately separates", () => {
    // A subset match used to collapse each of these pairs, dropping a real
    // competency before the reviewer ever saw it.
    const pairs = [
      ["Debugging", "Integration and debugging"],
      ["Communication", "Customer communication"],
      ["System design", "Design"],
      ["Testing", "Automated testing"],
      ["Ownership", "Code ownership"],
    ];

    for (const names of pairs) {
      const result = mergeNearDuplicates(names.map((name) => ({ name })));

      expect(result.merged.map((entry) => entry.name)).toEqual(names);
      expect(result.duplicates).toEqual([]);
    }
  });

  it("merges nothing when every name is distinct", () => {
    const result = mergeNearDuplicates([
      { name: "Debugging" },
      { name: "System design" },
      { name: "Communication" },
    ]);

    expect(result.merged).toHaveLength(3);
    expect(result.duplicates).toEqual([]);
  });
});

describe("mergeTaxonomyDuplicates", () => {
  it("merges exact taxonomy aliases after mapping", () => {
    const pairs = [
      ["Infrastructure as Code", "Infrastructure"],
      ["System design", "Distributed systems"],
      ["Collaboration", "Teamwork"],
      ["Experiment and evaluation design", "Evaluation design"],
      ["Data pipelines", "ETL"],
      ["Communication", "Written communication"],
    ];

    for (const names of pairs) {
      const result = mergeTaxonomyDuplicates(names.map((name) => ({ name })));

      expect(result.merged).toHaveLength(1);
      expect(result.duplicates).toHaveLength(1);
    }
  });

  it("does not merge fuzzy names that are not explicit aliases", () => {
    const pairs = [
      ["Testing", "Automated testing"],
      ["Ownership", "Code ownership"],
    ];

    for (const names of pairs) {
      const result = mergeTaxonomyDuplicates(names.map((name) => ({ name })));

      expect(result.merged).toHaveLength(2);
      expect(result.duplicates).toEqual([]);
    }
  });

  it("keeps distinct taxonomy entries separate", () => {
    const result = mergeTaxonomyDuplicates([
      { name: "Debugging" },
      { name: "Integration and debugging" },
      { name: "Communication" },
      { name: "Customer communication" },
    ]);

    expect(result.merged).toHaveLength(4);
    expect(result.duplicates).toEqual([]);
  });
});

describe("mapToTaxonomyExact", () => {
  it("matches explicit aliases only", () => {
    expect(mapToTaxonomyExact("Distributed systems")?.id).toBe("system-design");
    expect(mapToTaxonomyExact("Automated testing")).toBeUndefined();
  });
});

describe("mapToTaxonomy", () => {
  it("maps a longer name onto its taxonomy entry", () => {
    // Mapping is where a subset match belongs: "Automated testing" is the
    // "testing" competency, even though the two names must not be merged as
    // duplicates.
    expect(mapToTaxonomy("Automated testing")?.id).toBe("testing");
    expect(mapToTaxonomy("integration and debugging")?.id).toBe("integration");
  });

  it("returns nothing for a name outside the taxonomy", () => {
    expect(mapToTaxonomy("Underwater basket weaving")).toBeUndefined();
  });
});
