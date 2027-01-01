import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ProjectState, Source } from "@/lib/contracts";
import { analysePrompt, replyPrompt } from "@/lib/ai/prompts";
import {
  applyValidatedRepairs,
  collectInvalidExtractionCandidates,
  isRepairQuoteSemanticallySafe,
} from "@/lib/ai/repair";
import { compileArtifacts, createProjectState, updateItemManually } from "@/lib/engine";
import {
  getMissingTemplates,
  reconcileDecisionLifecycle,
} from "@/lib/engine/gaps";

const NOW = "2027-01-02T00:00:00.000Z";

function makeSource(text: string, id = "src_1", sequence = 1): Source {
  return { id, kind: "initial", text, createdAt: NOW, sequence };
}

describe("E22 final surgical reliability corrections", () => {
  it("1. replays retained E20-B case_01 museum extraction + quote_repair through createProjectState without losing French/Spanish items", () => {
    const run = path.join(
      os.homedir(),
      "Downloads/BriefReady-Evaluation-v6-Fresh/runs/e20b-408a804"
    );
    const capsPath = path.join(run, "provider_captures.jsonl");
    const stPath = path.join(run, "states/case_01_armB_t1.json");
    if (!fs.existsSync(capsPath) || !fs.existsSync(stPath)) return;

    const oldState = JSON.parse(fs.readFileSync(stPath, "utf8")) as ProjectState;
    const source = oldState.sources[0]!;
    const caps = fs
      .readFileSync(capsPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const rawExt = JSON.parse(caps.find((c) => c.schemaName === "extraction").content);
    const rawRep = JSON.parse(caps.find((c) => c.schemaName === "quote_repair").content);

    const invalid = collectInvalidExtractionCandidates(rawExt, source.text);
    const repaired = applyValidatedRepairs(rawExt, source.text, invalid, rawRep);
    expect(repaired.audit.repairedKeys).toEqual(["item:item_1", "item:item_2"]);
    expect(repaired.audit.rejectedKeys).toEqual([]);

    const created = createProjectState({
      projectId: "proj_museum_e22",
      source,
      draft: repaired.draft,
      now: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const titles = created.value.items.map((i) => i.title);
    expect(titles.some((t) => t.includes("French audio guide"))).toBe(true);
    expect(titles.some((t) => t.includes("Spanish audio guide"))).toBe(true);
    expect(created.value.reviewFlags.filter((f) => f.reason.includes("Quarantined"))).toEqual([]);

    // Boundary check #3: verify material deliverables persist in compiled brief AND
    // (once reviewed) in the compiled checklist.
    const compiled = compileArtifacts(created.value);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.brief).toContain("French audio guide");
    expect(compiled.value.brief).toContain("Spanish audio guide");
    expect(compiled.value.brief).toContain("MP3");
    expect(compiled.value.brief).toContain("original language");
    let reviewed = created.value;
    for (const item of created.value.items.filter(
      (i) => i.title.includes("French audio guide") || i.title.includes("Spanish audio guide")
    )) {
      const r = updateItemManually({
        project: reviewed,
        itemId: item.id,
        patch: { reviewStatus: "reviewed" },
        now: NOW,
        revisionId: `rev_review_${item.id}`,
      });
      expect(r.ok).toBe(true);
      if (r.ok) reviewed = r.value;
    }
    const compiledReviewed = compileArtifacts(reviewed);
    expect(compiledReviewed.ok).toBe(true);
    if (!compiledReviewed.ok) return;
    const checklistText = JSON.stringify(compiledReviewed.value.checklist);
    expect(checklistText).toContain("French audio guide");
    expect(checklistText).toContain("Spanish audio guide");
    expect(checklistText).toContain("MP3");
    expect(checklistText).toContain("original language");
  });

  it("1b. still rejects genuinely mismatched named entities during repair", () => {
    const srcText = "Our shipment data currently lives in PostgreSQL.";
    const safe = isRepairQuoteSemanticallySafe(
      {
        title: "Snowflake warehouse sync",
        description: "Pull shipment data from Snowflake daily.",
        commitment: "confirmed",
      },
      srcText,
      "shipment data currently lives in PostgreSQL",
      4,
      47
    );
    expect(safe).toBe(false);
  });

  it("2. retires open general.deadline template decision when confirmed deadline is established, but never on conflict or AI decisions", () => {
    const srcText = "Target launch is December 17.";
    const base: ProjectState = {
      schemaVersion: 1,
      id: "proj_e22_dl",
      title: "Portal",
      version: 2,
      createdAt: NOW,
      updatedAt: NOW,
      sources: [makeSource(srcText)],
      items: [
        {
          id: "item_dl",
          title: "Deadline is December 17",
          description: "",
          provenance: "client-quoted",
          commitment: "confirmed",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "reviewed",
          evidence: [{ sourceId: "src_1", quote: srcText, start: 0, end: srcText.length }],
          linkedDecisionIds: [],
        },
      ],
      decisions: [
        {
          id: "general.deadline",
          title: "Target timeline and deadline",
          question: "What is the target completion date or launch deadline?",
          linkedItemIds: [],
          evidence: [],
          origin: "missing",
          impact: "quote-blocking",
          status: "open",
          options: [],
          answer: null,
        },
        {
          id: "dec_ai",
          title: "Launch deadline approval",
          question: "Has leadership signed off on the launch deadline?",
          linkedItemIds: [],
          evidence: [],
          origin: "ambiguity",
          impact: "quote-blocking",
          status: "open",
          options: [],
          answer: null,
        },
      ],
      dependencies: [],
      recommendations: [],
      reviewFlags: [],
      revisions: [],
    };

    // With an open conflicting AI deadline decision, general.deadline stays open.
    const withAiConflict = reconcileDecisionLifecycle(base);
    expect(withAiConflict.decisions.find((d) => d.id === "general.deadline")?.status).toBe("open");

    // Without conflicting AI decision or conflict flag, template resolves with provenance while AI decision stays open.
    const withoutAiConflict = reconcileDecisionLifecycle({
      ...base,
      decisions: [base.decisions[0]!],
    });
    const resolved = withoutAiConflict.decisions.find((d) => d.id === "general.deadline");
    expect(resolved?.status).toBe("resolved");
    expect(resolved?.answer?.evidence.length).toBe(1);

    // Open conflict flag on deadline item prevents auto-resolution.
    const withConflictFlag = reconcileDecisionLifecycle({
      ...base,
      decisions: [base.decisions[0]!],
      reviewFlags: [
        {
          id: "flag_c",
          itemId: "item_dl",
          reason: "Conflicting dates.",
          status: "open",
          kind: "conflict",
        },
      ],
    });
    expect(withConflictFlag.decisions.find((d) => d.id === "general.deadline")?.status).toBe("open");

    // Boundary check #2: previously auto-resolved general.deadline reopens on subsequent conflict.
    const reopened = reconcileDecisionLifecycle({
      ...withoutAiConflict,
      reviewFlags: [
        {
          id: "flag_c2",
          itemId: "item_dl",
          reason: "Subsequent conflicting launch date.",
          status: "open",
          kind: "conflict",
        },
      ],
    });
    expect(reopened.decisions.find((d) => d.id === "general.deadline")?.status).toBe("open");
    expect(reopened.decisions.find((d) => d.id === "general.deadline")?.answer).toBeNull();
  });

  it("3. recognizes spelled-out cardinal durations like 'within three weeks'", () => {
    const srcText = "Deadline is within three weeks.";
    const confirmed: ProjectState = {
      schemaVersion: 1,
      id: "proj_pod",
      title: "Podcast",
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
      sources: [makeSource(srcText)],
      items: [
        {
          id: "item_dl",
          title: "Deadline is within three weeks",
          description: "",
          provenance: "client-quoted",
          commitment: "confirmed",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "reviewed",
          evidence: [{ sourceId: "src_1", quote: srcText, start: 0, end: srcText.length }],
          linkedDecisionIds: [],
        },
      ],
      decisions: [],
      dependencies: [],
      recommendations: [],
      reviewFlags: [],
      revisions: [],
    };
    expect(getMissingTemplates(confirmed).map((t) => t.key)).not.toContain("general.deadline");

    // Tentative deadline must NOT suppress general.deadline.
    const tentative: ProjectState = {
      ...confirmed,
      items: [{ ...confirmed.items[0]!, commitment: "tentative" }],
    };
    expect(getMissingTemplates(tentative).map((t) => t.key)).toContain("general.deadline");
  });

  it("4. downgrades quote-blocking decision to detail when all linked items are tentative with verified deferral evidence", () => {
    const evText = "Defer the donor microsite to next year after launch.";
    const state: ProjectState = {
      schemaVersion: 1,
      id: "proj_np",
      title: "Nonprofit",
      version: 2,
      createdAt: NOW,
      updatedAt: NOW,
      sources: [makeSource(evText)],
      items: [
        {
          id: "item_micro",
          title: "Donor microsite",
          description: "Deferred until next year.",
          provenance: "client-quoted",
          commitment: "tentative",
          specStatus: "under-specified",
          lifecycle: "active",
          reviewStatus: "pending",
          evidence: [{ sourceId: "src_1", quote: evText, start: 0, end: evText.length }],
          linkedDecisionIds: ["dec_micro"],
        },
      ],
      decisions: [
        {
          id: "dec_micro",
          title: "Donor microsite scope",
          question: "What pages go on the microsite?",
          linkedItemIds: ["item_micro"],
          evidence: [],
          origin: "missing",
          impact: "quote-blocking",
          status: "open",
          options: [],
          answer: null,
        },
      ],
      dependencies: [],
      recommendations: [],
      reviewFlags: [],
      revisions: [],
    };

    const reconciled = reconcileDecisionLifecycle(state);
    const dec = reconciled.decisions.find((d) => d.id === "dec_micro");
    expect(dec?.status).toBe("open");
    expect(dec?.impact).toBe("detail");

    // Boundary check #1: when linked item is subsequently confirmed for current scope
    // (still under-specified), historical deferral evidence MUST NOT prevent restoring quote-blocking.
    const promoted = reconcileDecisionLifecycle({
      ...reconciled,
      items: [
        {
          ...reconciled.items[0]!,
          commitment: "confirmed",
          specStatus: "under-specified",
        },
      ],
    });
    expect(promoted.decisions.find((d) => d.id === "dec_micro")?.impact).toBe(
      "quote-blocking"
    );
  });

  it("5 & 6. removes dampening prompt phrases and enforces independent sentence commitment", () => {
    const ap = analysePrompt("Need audio guide translation.");
    expect(ap.system).not.toContain("usually fewer than 4");
    expect(ap.system).toContain("independently verifiable deliverables");

    const rp = replyPrompt(
      {
        schemaVersion: 1,
        id: "p1",
        title: "Portal",
        version: 1,
        createdAt: NOW,
        updatedAt: NOW,
        sources: [makeSource("Build a portal.")],
        items: [],
        decisions: [],
        dependencies: [],
        recommendations: [],
        reviewFlags: [],
        revisions: [],
      },
      "Add a mandatory damage note."
    );
    expect(rp.system).not.toContain("Usually []");
    expect(rp.system).toContain("Judge each sentence's commitment status independently");
  });
});
