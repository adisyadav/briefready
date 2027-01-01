import { describe, expect, it } from "vitest";
import type { ProjectState, Source } from "@/lib/contracts";
import {
  compileArtifacts,
  createProjectState,
  recoverEvidenceQuote,
  validateExtraction,
  verifyEvidence,
  verifyEvidenceWithRecovery,
} from "@/lib/engine";
import { buildMissingDecisionsFromTemplates } from "@/lib/engine/gaps";
import { preserveNumericBudgetQualifier } from "@/lib/engine/shared";

function makeSource(id: string, text: string, sequence = 1): Source {
  return {
    id,
    kind: "initial",
    text,
    createdAt: "2027-01-02T00:00:00.000Z",
    sequence,
  };
}

describe("E19.1 — Deterministic reliability improvements", () => {
  describe("1. Deadline recognition & deliverables preservation", () => {
    it("suppresses general.deadline for ordinal dates and timeline cues (case_04 & case_05 patterns)", () => {
      const base = (text: string, title: string): ProjectState => {
        const s = makeSource("s1", text);
        return {
          schemaVersion: 1,
          id: "p1",
          title: "Project",
          version: 1,
          createdAt: s.createdAt,
          updatedAt: s.createdAt,
          sources: [s],
          items: [
            {
              id: "i1",
              title,
              description: "",
              provenance: "client-quoted",
              commitment: "confirmed",
              specStatus: "actionable",
              lifecycle: "active",
              reviewStatus: "reviewed",
              evidence: [{ sourceId: "s1", quote: text, start: 0, end: text.length }],
              linkedDecisionIds: [],
            },
          ],
          decisions: [],
          dependencies: [],
          recommendations: [],
          revisions: [],
          reviewFlags: [],
        };
      };

      const p1 = base("Launch 1st July se pehle chahiye.", "Deadline is before 1st July");
      expect(buildMissingDecisionsFromTemplates(p1).some((d) => d.id === "general.deadline")).toBe(false);

      const p2 = base("Timeline is 4 weeks from kickoff.", "Timeline is 4 weeks");
      expect(buildMissingDecisionsFromTemplates(p2).some((d) => d.id === "general.deadline")).toBe(false);

      const p3 = base("Target launch is 15th August.", "Deadline is 15th August");
      expect(buildMissingDecisionsFromTemplates(p3).some((d) => d.id === "general.deadline")).toBe(false);

      // Vague deadlines MUST still trigger general.deadline.
      const vague = base("Deadline is ASAP.", "Deadline is ASAP");
      expect(buildMissingDecisionsFromTemplates(vague).some((d) => d.id === "general.deadline")).toBe(true);
    });

    it("does NOT suppress general.deliverables solely because >= 2 confirmed items exist", () => {
      const s = makeSource("s1", "Need analytics dashboard and data export.");
      const proj: ProjectState = {
        schemaVersion: 1,
        id: "p2",
        title: "Analytics Engagement",
        version: 1,
        createdAt: s.createdAt,
        updatedAt: s.createdAt,
        sources: [s],
        items: [
          {
            id: "i1",
            title: "Analytics dashboard",
            description: "",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "s1", quote: "analytics dashboard", start: 5, end: 24 }],
            linkedDecisionIds: [],
          },
          {
            id: "i2",
            title: "Data export",
            description: "",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "s1", quote: "data export", start: 29, end: 40 }],
            linkedDecisionIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
        revisions: [],
        reviewFlags: [],
      };
      expect(buildMissingDecisionsFromTemplates(proj).some((d) => d.id === "general.deliverables")).toBe(true);
    });
  });

  describe("2. Unique ASCII case-only evidence recovery", () => {
    it("recovers unique ASCII case-only mismatch using the exact original source slice (case_06 T4 pattern)", () => {
      const src = makeSource(
        "s1",
        "Please make sure the $25 deposit still applies to cleanings and emergency exams."
      );
      const rawQuote = "please make sure the $25 deposit still applies to cleanings and emergency exams";
      const strict = verifyEvidence(src, [rawQuote]);
      expect(strict.ok).toBe(true);
      if (strict.ok) expect(strict.value.verified).toHaveLength(0);

      const res = verifyEvidenceWithRecovery(src, [rawQuote]);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.verified).toHaveLength(1);
      expect(res.value.verified[0]!.quote).toBe(
        "Please make sure the $25 deposit still applies to cleanings and emergency exams"
      );
      expect(res.value.recovered[0]!.recoveryKind).toBe("case-only");
      expect(res.warnings.some((w) => w.includes("case-only"))).toBe(true);
    });

    it("rejects ambiguous case-insensitive repeats, short strings, Unicode folding, and transliteration", () => {
      const repeated = "Please confirm. please confirm.";
      expect(recoverEvidenceQuote(repeated, "please confirm")).toBeNull();
      expect(recoverEvidenceQuote("Please ok.", "please ok")).toBeNull();
      expect(recoverEvidenceQuote("Provide Wi\u2011Fi access.", "provide wi-fi access")).toBeNull();
      expect(
        recoverEvidenceQuote(
          "button ke saath add kar dena",
          "button ke साथ add kar dena"
        )
      ).toBeNull();
    });
  });

  describe("3. Semantic qualifier preservation in authoritative state", () => {
    it("preserves ceiling and approximate budget qualifiers when AI flattens title", () => {
      const s1 = makeSource("s1", "Budget can move up to $13,500 for this work.", 1);
      const val = validateExtraction(s1, {
        projectTitle: "Clinic Portal",
        items: [
          {
            tempId: "i1",
            title: "Budget is $13,500",
            description: "",
            commitment: "confirmed",
            specStatus: "actionable",
            evidenceQuotes: ["Budget can move up to $13,500 for this work."],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
      });
      expect(val.ok).toBe(true);
      if (!val.ok) return;
      const st = createProjectState({
        projectId: "p3",
        source: s1,
        draft: val.value.draft,
        now: s1.createdAt,
      });
      expect(st.ok).toBe(true);
      if (!st.ok) return;
      expect(st.value.items[0]!.description).toContain("Budget ceiling");

      // Title already having qualifier is untouched.
      const s2 = makeSource("s2", "Budget is roughly 12,000 hai.", 2);
      const map = new Map([[s1.id, s1], [s2.id, s2]]);
      expect(
        preserveNumericBudgetQualifier("Budget is up to $13,500", "", st.value.items[0]!.evidence, map)
      ).toBe("");
      // Approximate Hinglish qualifier preserved.
      expect(
        preserveNumericBudgetQualifier(
          "Budget is 12,000",
          "",
          [{ sourceId: "s2", quote: s2.text, start: 0, end: s2.text.length }],
          map
        )
      ).toContain("Approximate budget");
      // Unrelated historical amount does NOT leak qualifier.
      expect(
        preserveNumericBudgetQualifier(
          "Budget is $13,500",
          "",
          [{ sourceId: "s2", quote: s2.text, start: 0, end: s2.text.length }],
          map
        )
      ).toBe("");

      // Qualifier lifecycle transitions: strip/replace rather than accumulate.
      const sFixed = makeSource("s3", "Budget is $13,500 final.", 3);
      const sApprox = makeSource("s4", "Budget is around $13,500.", 4);
      const lifecycleMap = new Map([[s1.id, s1], [sFixed.id, sFixed], [sApprox.id, sApprox]]);
      const seqMap = new Map([[s1.id, 1], [sFixed.id, 3], [sApprox.id, 4]]);
      // Ceiling -> fixed: obsolete ceiling note is removed.
      expect(
        preserveNumericBudgetQualifier(
          "Budget is $13,500",
          "Initial note. Budget ceiling (maximum per client quote).",
          [{ sourceId: "s3", quote: sFixed.text, start: 0, end: sFixed.text.length }],
          lifecycleMap,
          seqMap
        )
      ).toBe("Initial note.");
      // Approximate -> fixed: obsolete approximate note is removed.
      expect(
        preserveNumericBudgetQualifier(
          "Budget is $13,500",
          "Approximate budget (not a fixed final quote).",
          [{ sourceId: "s3", quote: sFixed.text, start: 0, end: sFixed.text.length }],
          lifecycleMap,
          seqMap
        )
      ).toBe("");
      // Ceiling -> approximate (newer sequence wins): replaced cleanly, not accumulated.
      expect(
        preserveNumericBudgetQualifier(
          "Budget is $13,500",
          "Budget ceiling (maximum per client quote).",
          [
            { sourceId: "s1", quote: s1.text, start: 0, end: s1.text.length },
            { sourceId: "s4", quote: sApprox.text, start: 0, end: sApprox.text.length },
          ],
          lifecycleMap,
          seqMap
        )
      ).toBe("Approximate budget (not a fixed final quote).");
    });
  });

  describe("4. Structural stale-recommendation detection", () => {
    it("isolates recommendations referencing entities explicitly replaced in revision history (case_05 T2 pattern)", () => {
      const s1 = makeSource("s1", "Pull daily shipment data from Snowflake database.", 1);
      const proj: ProjectState = {
        schemaVersion: 1,
        id: "p4",
        title: "Logistics BI",
        version: 2,
        createdAt: s1.createdAt,
        updatedAt: s1.createdAt,
        sources: [s1],
        items: [
          {
            id: "item_2",
            title: "Pull daily shipment data from Snowflake database",
            description: "",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "s1", quote: s1.text, start: 0, end: s1.text.length }],
            linkedDecisionIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [
          {
            id: "rec_old",
            title: "Schedule daily data refresh",
            description: "Configure Power BI to refresh the PostgreSQL data each morning.",
            category: "best-practice",
            status: "pending",
          },
          {
            id: "rec_valid",
            title: "Add drill-down capabilities",
            description: "Click through summary metrics to inspect Snowflake shipment rows.",
            category: "best-practice",
            status: "pending",
          },
        ],
        revisions: [
          {
            id: "rev_1",
            sourceId: "s1",
            summary: "Updated data source",
            createdAt: s1.createdAt,
            changes: [
              {
                type: "update_item",
                itemId: "item_2",
                previous: { title: "Pull daily shipment data from PostgreSQL database" },
                next: { title: "Pull daily shipment data from Snowflake database" },
              },
            ],
          },
        ],
        reviewFlags: [],
      };

      const compiled = compileArtifacts(proj);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.error));
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;
      expect(compiled.warnings.some((w) => w.toLowerCase().includes("postgresql"))).toBe(true);
      expect(compiled.value.brief).toContain("Outdated recommendations");
      // Valid Snowflake recommendation stays under current recommendations.
      const recSection = compiled.value.brief.split("Outdated recommendations")[0]!;
      expect(recSection).toContain("Add drill-down capabilities");
      expect(recSection).not.toContain("Schedule daily data refresh");

      // If PostgreSQL becomes active again in scope, recommendation is no longer stale.
      const reactivated: ProjectState = {
        ...proj,
        items: [
          ...proj.items,
          {
            id: "item_pg",
            title: "Keep PostgreSQL backup mirror",
            description: "",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "s1", quote: s1.text, start: 0, end: s1.text.length }],
            linkedDecisionIds: [],
          },
        ],
      };
      const recomp = compileArtifacts(reactivated);
      expect(recomp.ok).toBe(true);
      if (!recomp.ok) return;
      expect(recomp.warnings.some((w) => w.toLowerCase().includes("postgresql"))).toBe(false);
      expect(recomp.value.brief).not.toContain("Outdated recommendations");
    });
  });
});
