import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ChangeProposal, ProjectState, Source } from "@/lib/contracts";
import { analysePrompt, replyPrompt } from "@/lib/ai/prompts";
import {
  buildProposalFromReply,
  partitionProposalByAuthorization,
} from "@/lib/engine";
import { preserveNumericBudgetQualifier } from "@/lib/engine/shared";

const NOW = "2027-01-02T00:00:00.000Z";
const LATER = "2027-01-02T00:05:00.000Z";

function makeSource(text: string, id = "src_1", sequence = 1): Source {
  return { id, kind: "initial", text, createdAt: NOW, sequence };
}

describe("E21 targeted reliability corrections", () => {
  it("P1: never annotates deposits, fees, subscriptions, or unit costs as approximate project budgets", () => {
    const text =
      "We might want patients to pay a $25 refundable deposit via Stripe, and we're also thinking about adding a patient portal.";
    const src = makeSource(text);
    const quote = "$25 refundable deposit via Stripe";
    const start = text.indexOf(quote);
    const ev = [{ sourceId: src.id, quote, start, end: start + quote.length }];
    const map = new Map([[src.id, src]]);

    const depositDesc = preserveNumericBudgetQualifier(
      "Refundable deposit of $25 via Stripe",
      "Patients pay a $25 refundable deposit.",
      ev,
      map
    );
    expect(depositDesc).not.toContain("Approximate budget");
    expect(depositDesc).not.toContain("Budget ceiling");

    const feeDesc = preserveNumericBudgetQualifier(
      "Transaction fee of $2 per booking",
      "Stripe fee.",
      ev,
      map
    );
    expect(feeDesc).not.toContain("Approximate budget");

    const subDesc = preserveNumericBudgetQualifier(
      "Monthly subscription is $49 per month",
      "CRM license.",
      ev,
      map
    );
    expect(subDesc).not.toContain("Approximate budget");

    // Stale note on non-budget item is cleanly stripped.
    const cleaned = preserveNumericBudgetQualifier(
      "Refundable deposit of $25 via Stripe",
      "Patients pay a $25 refundable deposit. Approximate budget (not a fixed final quote).",
      ev,
      map
    );
    expect(cleaned).toBe("Patients pay a $25 refundable deposit.");
  });

  it("P1: still preserves approximate and ceiling qualifiers on actual project budgets", () => {
    const approxText = "Project budget is about $12,000 for the initial rollout.";
    const approxSrc = makeSource(approxText);
    const approxQuote = "budget is about $12,000";
    const approxStart = approxText.indexOf(approxQuote);
    expect(
      preserveNumericBudgetQualifier(
        "Budget is $12,000",
        "",
        [
          {
            sourceId: approxSrc.id,
            quote: approxQuote,
            start: approxStart,
            end: approxStart + approxQuote.length,
          },
        ],
        new Map([[approxSrc.id, approxSrc]])
      )
    ).toContain("Approximate budget");

    // Non-numeric "thinking about" MUST NOT trigger approximate note on an exact budget.
    const exactText = "Budget is $12,000 and we're thinking about adding SMS later.";
    const exactSrc = makeSource(exactText);
    const exactQuote = "Budget is $12,000";
    const exactRes = preserveNumericBudgetQualifier(
      "Budget is $12,000",
      "",
      [{ sourceId: exactSrc.id, quote: exactQuote, start: 0, end: exactQuote.length }],
      new Map([[exactSrc.id, exactSrc]])
    );
    expect(exactRes).toBe("");
  });

  it("P3: preserves existing non-empty material description when a partial update sends empty description", () => {
    const srcText = "Keep patient portal login deferred to Phase 2 after launch.";
    const project: ProjectState = {
      schemaVersion: 1,
      id: "proj_e21",
      title: "Dental Portal",
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
      sources: [makeSource(srcText)],
      items: [
        {
          id: "item_portal",
          title: "Patient portal login",
          description: "Deferred to Phase 2 after initial rollout.",
          provenance: "client-quoted",
          commitment: "tentative",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "pending",
          evidence: [
            { sourceId: "src_1", quote: srcText, start: 0, end: srcText.length },
          ],
          linkedDecisionIds: [],
        },
      ],
      decisions: [],
      dependencies: [],
      recommendations: [],
      reviewFlags: [],
      revisions: [],
    };

    const replyText = "Portal login for past invoices is still Phase 2.";
    const built = buildProposalFromReply({
      project,
      source: {
        id: "src_reply",
        kind: "reply",
        text: replyText,
        createdAt: LATER,
      },
      replyDraft: {
        summary: "Updated portal title only.",
        newItems: [],
        itemUpdates: [
          {
            targetItemId: "item_portal",
            title: "Patient portal login to view past invoices",
            description: "",
            evidenceQuotes: [replyText],
          },
        ],
        decisionResolutions: [],
        newDecisions: [],
        newRecommendations: [],
      },
      proposalId: "prop_e21",
    });

    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const upd = built.value.changes.find((c) => c.type === "update_item");
    expect(upd?.type).toBe("update_item");
    if (upd?.type === "update_item") {
      // Empty description MUST NOT overwrite the existing material description.
      expect(upd.next.description).toBeUndefined();
    }
  });

  it("P2: prompts enforce shortest single-clause evidence and preserve Phase 2 details", () => {
    const ap = analysePrompt("Build a portal.");
    expect(ap.system).toContain("SHORTEST single-clause quote");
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
      "Move portal to Phase 2."
    );
    expect(rp.system).toContain("SHORTEST single-clause quote");
    expect(rp.system).toContain("Never erase existing material details");
    expect(rp.system).toContain("Phase 2");
  });

  it("P2: replays both E18-B (3/4) and E20-A (1/6) case_06 T5 held proposals conservatively", () => {
    const e18bDir = path.join(
      os.homedir(),
      "Downloads/BriefReady-Evaluation-v5-Fresh/runs/e18b-bb7454b-complete/states"
    );
    const e20aDir = path.join(
      os.homedir(),
      "Downloads/BriefReady-Evaluation-v6-Regression/runs/e20a-c471b2a/states"
    );
    if (
      fs.existsSync(path.join(e18bDir, "case_06_armB_t4.json")) &&
      fs.existsSync(path.join(e18bDir, "case_06_armB_t5_held_proposal.json"))
    ) {
      const t4 = JSON.parse(
        fs.readFileSync(path.join(e18bDir, "case_06_armB_t4.json"), "utf8")
      ) as ProjectState;
      const t5 = JSON.parse(
        fs.readFileSync(path.join(e18bDir, "case_06_armB_t5_held_proposal.json"), "utf8")
      ) as ChangeProposal;
      const res = partitionProposalByAuthorization({ project: t4, proposal: t5 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.applicableProposal?.changes.length).toBe(3);
        expect(res.value.heldProposal?.changes.length).toBe(4);
      }
    }
    if (
      fs.existsSync(path.join(e20aDir, "case_06_armB_t4.json")) &&
      fs.existsSync(path.join(e20aDir, "case_06_armB_t5_held_proposal.json"))
    ) {
      const t4 = JSON.parse(
        fs.readFileSync(path.join(e20aDir, "case_06_armB_t4.json"), "utf8")
      ) as ProjectState;
      const t5 = JSON.parse(
        fs.readFileSync(path.join(e20aDir, "case_06_armB_t5_held_proposal.json"), "utf8")
      ) as ChangeProposal;
      const res = partitionProposalByAuthorization({ project: t4, proposal: t5 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.applicableProposal).toBeNull();
        expect(res.value.heldProposal?.changes.length).toBe(6);
      }
    }
  });
});
