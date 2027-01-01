import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ChangeProposal, ProjectState } from "@/lib/contracts";
import {
  applyIndependentChangesWithHold,
  applyProposal,
  authorizeProposalPendingChanges,
  partitionProposalByAuthorization,
  rebindHeldProposal,
  validateProjectState,
} from "@/lib/engine";
import {
  HELD_PROPOSALS_KEY,
  loadHeldProposals,
  recoverHeldProposalForProject,
  saveHeldProposalForProject,
  saveHeldProposals,
  saveProposalBackupForProject,
} from "@/features/workspace/persistence";

const NOW = "2027-01-02T00:00:00.000Z";
const LATER = "2027-01-02T00:05:00.000Z";

function makeMemoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

function makeBaseProject(overrides: Partial<ProjectState> = {}): ProjectState {
  return {
    schemaVersion: 1,
    id: "proj_p193",
    title: "Test Project",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    sources: [
      {
        id: "src_1",
        kind: "initial",
        text: "Build a website. Deadline is August 15. Budget is $10,000.",
        createdAt: NOW,
        sequence: 1,
      },
    ],
    items: [
      {
        id: "item_deadline",
        title: "Deadline is August 15",
        description: "",
        provenance: "client-quoted",
        commitment: "confirmed",
        specStatus: "actionable",
        lifecycle: "active",
        reviewStatus: "reviewed",
        evidence: [
          {
            sourceId: "src_1",
            quote: "Deadline is August 15",
            start: 17,
            end: 38,
          },
        ],
        linkedDecisionIds: [],
      },
      {
        id: "item_budget",
        title: "Budget is $10,000",
        description: "",
        provenance: "client-quoted",
        commitment: "confirmed",
        specStatus: "actionable",
        lifecycle: "active",
        reviewStatus: "reviewed",
        evidence: [
          {
            sourceId: "src_1",
            quote: "Budget is $10,000",
            start: 40,
            end: 57,
          },
        ],
        linkedDecisionIds: [],
      },
    ],
    decisions: [
      {
        id: "dec_1",
        title: "Confirm deadline change",
        question: "Move deadline to August 29?",
        linkedItemIds: ["item_deadline"],
        evidence: [],
        origin: "ambiguity",
        impact: "effort-shaping",
        status: "open",
        options: [
          { id: "opt_keep", label: "Keep" },
          { id: "opt_accept", label: "Accept" },
        ],
        answer: null,
        pendingChange: {
          id: "pchg_1",
          targetItemId: "item_deadline",
          acceptOptionId: "opt_accept",
          operation: {
            kind: "revise",
            previous: { title: "Deadline is August 15" },
            next: { title: "Deadline is August 29" },
          },
          proposalEvidence: [
            {
              sourceId: "src_1",
              quote: "Deadline is August 15",
              start: 17,
              end: 38,
            },
          ],
          status: "pending",
        },
      },
    ],
    dependencies: [],
    recommendations: [],
    reviewFlags: [],
    revisions: [],
    ...overrides,
  };
}

function makeMixedProposal(project: ProjectState): ChangeProposal {
  const replyText =
    "Deliver source code in GitHub. Also update deadline to August 29. Add QA staging before August 29. Budget is now $12,000.";
  const srcId = "src_reply_2";
  return {
    id: "prop_1",
    projectId: project.id,
    baseVersion: project.version,
    source: {
      id: srcId,
      kind: "reply",
      text: replyText,
      createdAt: LATER,
      sequence: project.sources.length + 1,
    },
    changes: [
      {
        type: "add_item",
        item: {
          id: "item_github",
          title: "Deliver source code in GitHub",
          description: "",
          provenance: "client-quoted",
          commitment: "confirmed",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "pending",
          evidence: [
            {
              sourceId: srcId,
              quote: "Deliver source code in GitHub",
              start: 0,
              end: 29,
            },
          ],
          linkedDecisionIds: [],
        },
      },
      {
        type: "add_item",
        item: {
          id: "item_qa",
          title: "QA staging before August 29",
          description: "",
          provenance: "client-quoted",
          commitment: "confirmed",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "pending",
          evidence: [
            {
              sourceId: srcId,
              quote: "Add QA staging before August 29",
              start: 66,
              end: 97,
            },
          ],
          linkedDecisionIds: [],
        },
      },
      {
        type: "resolve_decision",
        decisionId: "dec_1",
        previousStatus: "open",
        previousAnswer: null,
        nextStatus: "resolved",
        nextAnswer: {
          optionId: "opt_accept",
          text: "Accept",
          evidence: [
            {
              sourceId: srcId,
              quote: "update deadline to August 29",
              start: 36,
              end: 64,
            },
          ],
          authorizationBinding: {
            decisionId: "dec_1",
            pendingChangeId: "pchg_1",
            operationFingerprint:
              'op:{"kind":"revise","next":{"title":"Deadline is August 29"},"previous":{"title":"Deadline is August 15"}}',
            baseVersion: project.version,
            mode: "ai-proposal",
            evidence: [
              {
                sourceId: srcId,
                quote: "update deadline to August 29",
                start: 36,
                end: 64,
              },
            ],
            verifiedAt: LATER,
          },
        },
      },
      {
        type: "update_item",
        itemId: "item_deadline",
        previous: { title: "Deadline is August 15" },
        next: { title: "Deadline is August 29" },
      },
      {
        type: "update_item",
        itemId: "item_budget",
        previous: { title: "Budget is $10,000" },
        next: {
          title: "Budget is $12,000",
          evidence: [
            {
              sourceId: "src_1",
              quote: "Budget is $10,000",
              start: 40,
              end: 57,
            },
            {
              sourceId: srcId,
              quote: "Budget is now $12,000",
              start: 99,
              end: 120,
            },
          ],
        },
      },
    ],
    reviewFlags: [
      {
        id: "flag_auth_1",
        itemId: "item_deadline",
        reason: 'Pending change "pchg_1" requires explicit builder verification.',
        status: "open",
        kind: "authorization-hold",
        decisionId: "dec_1",
      },
    ],
  };
}

describe("E19.3 dependency-aware authorization partitioning", () => {
  it("replays retained E18-B case_06 T5 proposal: 3 independent applied, 4 held, then authorized cleanly", () => {
    const dir = path.join(
      os.homedir(),
      "Downloads/BriefReady-Evaluation-v5-Fresh/runs/e18b-bb7454b-complete/states"
    );
    const t4Path = path.join(dir, "case_06_armB_t4.json");
    const t5Path = path.join(dir, "case_06_armB_t5_held_proposal.json");
    if (!fs.existsSync(t4Path) || !fs.existsSync(t5Path)) {
      return;
    }

    const t4 = JSON.parse(fs.readFileSync(t4Path, "utf8")) as ProjectState;
    const t5 = JSON.parse(fs.readFileSync(t5Path, "utf8")) as ChangeProposal;

    const orchestrated = applyIndependentChangesWithHold({
      project: t4,
      proposal: t5,
      now: "2027-01-01T21:00:00.000Z",
      revisionId: "rev_e193_ind",
    });
    expect(orchestrated.ok).toBe(true);
    if (!orchestrated.ok) return;

    const { project: afterInd, appliedProposal, heldProposal } = orchestrated.value;
    expect(appliedProposal?.changes.length).toBe(3);
    expect(heldProposal?.changes.length).toBe(4);
    expect(afterInd.version).toBe(5);
    expect(afterInd.sources.filter((s) => s.id === t5.source.id).length).toBe(1);
    expect(afterInd.items.some((i) => i.id === "item_reply_3")).toBe(true);
    expect(afterInd.items.some((i) => i.id === "item_reply_5")).toBe(true);
    expect(afterInd.items.find((i) => i.id === "item_5")?.title).toBe(
      "Budget is $13,500"
    );
    // item_reply_4 overlaps August 29 span -> MUST remain held.
    expect(afterInd.items.some((i) => i.id === "item_reply_4")).toBe(false);
    expect(afterInd.items.find((i) => i.id === "item_4")?.title).toBe(
      "Deadline is August 15"
    );

    // Unverified held proposal MUST still be rejected by applyProposal.
    const unverified = applyProposal({
      project: afterInd,
      proposal: heldProposal!,
      now: "2027-01-01T21:01:00.000Z",
      revisionId: "rev_e193_unverified",
    });
    expect(unverified.ok).toBe(false);

    // Explicitly authorize held proposal & apply atomically without duplicating source.
    const authorized = authorizeProposalPendingChanges({
      project: afterInd,
      proposal: heldProposal!,
      decisionIds: ["dec_reply_1"],
      verifiedAt: "2027-01-01T21:02:00.000Z",
    });
    expect(authorized.ok).toBe(true);
    if (!authorized.ok) return;

    const afterAuth = applyProposal({
      project: afterInd,
      proposal: authorized.value,
      now: "2027-01-01T21:02:00.000Z",
      revisionId: "rev_e193_auth",
    });
    expect(afterAuth.ok).toBe(true);
    if (!afterAuth.ok) return;

    expect(afterAuth.value.version).toBe(6);
    expect(afterAuth.value.items.some((i) => i.id === "item_reply_4")).toBe(true);
    expect(afterAuth.value.items.find((i) => i.id === "item_4")?.title).toBe(
      "Deadline is August 29"
    );
    // Canonical source preserved exactly once across BOTH transactions!
    expect(afterAuth.value.sources.filter((s) => s.id === t5.source.id).length).toBe(1);
    expect(validateProjectState(afterAuth.value).ok).toBe(true);

    // Reapplying original independent proposal fails STALE_VERSION (no duplicates).
    const replayInd = applyProposal({
      project: afterAuth.value,
      proposal: appliedProposal!,
      now: "2027-01-01T21:03:00.000Z",
      revisionId: "rev_e193_dup",
    });
    expect(replayInd.ok).toBe(false);
    if (!replayInd.ok) expect(replayInd.error.code).toBe("STALE_VERSION");
  });

  it("holds transitive dependency-rule targets even with unrelated IDs and evidence", () => {
    const project = makeBaseProject({
      dependencies: [
        {
          id: "dep_1",
          triggerDecisionId: "dec_1",
          condition: { operator: "equals", optionId: "opt_accept" },
          effects: [
            { targetType: "item", targetId: "item_budget", action: "activate" },
          ],
        },
      ],
    });
    const prop = makeMixedProposal(project);
    const res = partitionProposalByAuthorization({ project, proposal: prop });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // item_budget MUST be pulled into held due to dep_1 from dec_1.
    const heldItemIds = res.value.heldProposal?.changes
      .filter((c) => c.type === "update_item")
      .map((c) => c.itemId);
    expect(heldItemIds).toContain("item_budget");
    expect(heldItemIds).toContain("item_deadline");
    // item_github remains independent.
    expect(res.value.applicableProposal?.changes.length).toBe(1);
  });

  it("holds implicit semantic references and anaphoric back-references without shared keywords", () => {
    const project = makeBaseProject();
    const prop = makeMixedProposal(project);
    prop.source.text += " Keep the same deadline for onboarding.";
    prop.changes.push({
      type: "add_item",
      item: {
        id: "item_onboarding",
        title: "Keep the same deadline for onboarding",
        description: "",
        provenance: "client-quoted",
        commitment: "confirmed",
        specStatus: "actionable",
        lifecycle: "active",
        reviewStatus: "pending",
        evidence: [
          {
            sourceId: prop.source.id,
            quote: "Keep the same deadline for onboarding",
            start: prop.source.text.indexOf("Keep the same deadline"),
            end: prop.source.text.indexOf("Keep the same deadline") + 37,
          },
        ],
        linkedDecisionIds: [],
      },
    });

    const res = partitionProposalByAuthorization({ project, proposal: prop });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(
      res.value.heldProposal?.changes.some(
        (c) => c.type === "add_item" && c.item.id === "item_onboarding"
      )
    ).toBe(true);
  });

  it("prevents duplicate or spoofed source insertion in validateProposal", () => {
    const project = makeBaseProject();
    const prop = makeMixedProposal(project);
    const first = applyIndependentChangesWithHold({
      project,
      proposal: prop,
      now: LATER,
      revisionId: "rev_dup_1",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const spoofedHeld: ChangeProposal = {
      ...first.value.heldProposal!,
      source: {
        ...first.value.heldProposal!.source,
        text: "Spoofed text pretending to share the same source ID.",
      },
    };
    const res = applyProposal({
      project: first.value.project,
      proposal: spoofedHeld,
      now: "2027-01-02T00:06:00.000Z",
      revisionId: "rev_dup_2",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("DUPLICATE_ID");
  });

  it("fails closed in rebindHeldProposal when a target item precondition drifted", () => {
    const project = makeBaseProject();
    const prop = makeMixedProposal(project);
    const part = partitionProposalByAuthorization({ project, proposal: prop });
    expect(part.ok).toBe(true);
    if (!part.ok) return;

    const driftedProject: ProjectState = {
      ...project,
      version: 2,
      items: project.items.map((i) =>
        i.id === "item_deadline" ? { ...i, title: "Deadline is September 1" } : i
      ),
    };
    const rebound = rebindHeldProposal({
      previousProject: project,
      nextProject: driftedProject,
      heldProposal: part.value.heldProposal!,
    });
    expect(rebound.ok).toBe(false);
  });

  it("handles zero-independent and zero-held proposals cleanly", () => {
    const project = makeBaseProject();
    const prop = makeMixedProposal(project);

    // Zero-held: remove resolve_decision and flag.
    const noHold: ChangeProposal = {
      ...prop,
      changes: [prop.changes[0]!],
      reviewFlags: [],
    };
    const resNoHold = partitionProposalByAuthorization({
      project,
      proposal: noHold,
    });
    expect(resNoHold.ok).toBe(true);
    if (resNoHold.ok) {
      expect(resNoHold.value.heldProposal).toBeNull();
      expect(resNoHold.value.applicableProposal?.changes.length).toBe(1);
    }

    // Zero-independent: only held resolve_decision.
    const allHeld: ChangeProposal = {
      ...prop,
      changes: [prop.changes[2]!, prop.changes[3]!],
    };
    const resAllHeld = partitionProposalByAuthorization({
      project,
      proposal: allHeld,
    });
    expect(resAllHeld.ok).toBe(true);
    if (resAllHeld.ok) {
      expect(resAllHeld.value.applicableProposal).toBeNull();
      expect(resAllHeld.value.heldProposal?.changes.length).toBe(2);
    }
  });

  it("persists and restores held proposals across reloads without changing ProjectState schema", () => {
    const storage = makeMemoryStorage();
    const project = makeBaseProject();
    const prop = makeMixedProposal(project);
    expect(saveHeldProposals({ [project.id]: prop }, storage)).toBe(true);
    expect(storage.getItem(HELD_PROPOSALS_KEY)).toBeTruthy();

    const loaded = loadHeldProposals(storage);
    expect(loaded[project.id]?.id).toBe(prop.id);
    expect(loaded[project.id]?.baseVersion).toBe(project.version);
  });

  it("preserves open conditional-scope and conflict review gates alongside authorization holds", () => {
    const project = makeBaseProject({
      reviewFlags: [
        {
          id: "flag_cond",
          itemId: "item_budget",
          reason: "Conditional scope awaiting confirmation.",
          status: "open",
          kind: "conditional-scope",
        },
      ],
    });
    const prop = makeMixedProposal(project);
    const res = partitionProposalByAuthorization({ project, proposal: prop });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // item_budget has an open conditional-scope gate -> conservatively held.
    expect(
      res.value.heldProposal?.changes.some(
        (c) => c.type === "update_item" && c.itemId === "item_budget"
      )
    ).toBe(true);
  });

  it("rejects fabricated :held proposals lacking a real pending-change target or sequence", () => {
    const project = makeBaseProject();
    const fabricatedNoTarget: ChangeProposal = {
      id: "fake_prop:held",
      projectId: project.id,
      baseVersion: project.version,
      source: { ...project.sources[0]! },
      changes: [
        {
          type: "add_item",
          item: {
            id: "item_smuggled",
            title: "Smuggled item",
            description: "",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "pending",
            evidence: [
              {
                sourceId: project.sources[0]!.id,
                quote: "Build a website",
                start: 0,
                end: 15,
              },
            ],
            linkedDecisionIds: [],
          },
        },
      ],
      reviewFlags: [],
    };
    const res1 = applyProposal({
      project,
      proposal: fabricatedNoTarget,
      now: LATER,
      revisionId: "rev_fake_1",
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error.code).toBe("DUPLICATE_ID");

    // Missing sequence on :held proposal must also fail DUPLICATE_ID.
    const prop = makeMixedProposal(project);
    const first = applyIndependentChangesWithHold({
      project,
      proposal: prop,
      now: LATER,
      revisionId: "rev_seq_1",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const { sequence: _dropped, ...sourceWithoutSeq } = first.value.heldProposal!.source;
    void _dropped;
    const res2 = applyProposal({
      project: first.value.project,
      proposal: { ...first.value.heldProposal!, source: sourceWithoutSeq },
      now: "2027-01-02T00:06:00.000Z",
      revisionId: "rev_seq_2",
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error.code).toBe("DUPLICATE_ID");
  });

  it("handles storage quota failure and prevents cross-tab overwrite of held proposals", () => {
    const project = makeBaseProject();
    const propV1 = makeMixedProposal(project);
    const propV2: ChangeProposal = {
      ...propV1,
      id: "prop_other_tab:held",
      baseVersion: 2,
    };
    const otherProjProp: ChangeProposal = {
      ...propV1,
      id: "prop_p2:held",
      projectId: "proj_other",
    };

    const mem = makeMemoryStorage();
    expect(saveHeldProposalForProject("proj_other", otherProjProp, mem).ok).toBe(true);
    expect(saveHeldProposalForProject(project.id, propV2, mem).ok).toBe(true);

    // Stale tab attempting to write baseVersion 1 MUST NOT overwrite baseVersion 2.
    const staleWrite = saveHeldProposalForProject(project.id, propV1, mem);
    expect(staleWrite.ok).toBe(false);
    expect(staleWrite.reason).toBe("stale-tab");

    // Stale tab attempting to DELETE with expectedBaseVersion 1 MUST NOT erase baseVersion 2.
    const staleDelete = saveHeldProposalForProject(project.id, null, mem, {
      expectedBaseVersion: 1,
    });
    expect(staleDelete.ok).toBe(false);
    expect(staleDelete.reason).toBe("stale-tab");

    const loaded = loadHeldProposals(mem);
    expect(loaded[project.id]?.baseVersion).toBe(2);
    // Unrelated project's held proposal MUST remain intact.
    expect(loaded["proj_other"]?.id).toBe("prop_p2:held");

    // Quota exhaustion returns structured storage-error without throwing.
    const fullStorage: Pick<Storage, "getItem" | "setItem"> = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const quotaRes = saveHeldProposalForProject(project.id, propV1, fullStorage);
    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.reason).toBe("storage-error");
  });

  it("keeps multiple independent authorization roots held together with their closures", () => {
    const base = makeBaseProject();
    const project: ProjectState = {
      ...base,
      decisions: [
        ...base.decisions,
        {
          id: "dec_2",
          title: "Confirm budget change",
          question: "Move budget to $12,000?",
          linkedItemIds: ["item_budget"],
          evidence: [],
          origin: "ambiguity",
          impact: "effort-shaping",
          status: "open",
          options: [
            { id: "opt_keep_b", label: "Keep" },
            { id: "opt_accept_b", label: "Accept" },
          ],
          answer: null,
          pendingChange: {
            id: "pchg_2",
            targetItemId: "item_budget",
            acceptOptionId: "opt_accept_b",
            operation: {
              kind: "revise",
              previous: { title: "Budget is $10,000" },
              next: { title: "Budget is $12,000" },
            },
            proposalEvidence: [
              {
                sourceId: "src_1",
                quote: "Budget is $10,000",
                start: 40,
                end: 57,
              },
            ],
            status: "pending",
          },
        },
      ],
    };
    const prop = makeMixedProposal(project);
    prop.changes.push({
      type: "resolve_decision",
      decisionId: "dec_2",
      previousStatus: "open",
      previousAnswer: null,
      nextStatus: "resolved",
      nextAnswer: {
        optionId: "opt_accept_b",
        text: "Accept",
        evidence: [
          {
            sourceId: prop.source.id,
            quote: "Budget is now $12,000",
            start: 99,
            end: 120,
          },
        ],
        authorizationBinding: {
          decisionId: "dec_2",
          pendingChangeId: "pchg_2",
          operationFingerprint:
            'op:{"kind":"revise","next":{"title":"Budget is $12,000"},"previous":{"title":"Budget is $10,000"}}',
          baseVersion: project.version,
          mode: "ai-proposal",
          evidence: [
            {
              sourceId: prop.source.id,
              quote: "Budget is now $12,000",
              start: 99,
              end: 120,
            },
          ],
          verifiedAt: LATER,
        },
      },
    });

    const res = partitionProposalByAuthorization({ project, proposal: prop });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // Only item_github is independent; dec_1, dec_2, item_deadline, item_budget, item_qa are all held.
    expect(res.value.applicableProposal?.changes.length).toBe(1);
    expect(res.value.heldGroups[0]?.rootDecisionIds.sort()).toEqual(["dec_1", "dec_2"]);
  });

  it("recovers full original unapplied proposal if interrupted between held save and project save", () => {
    const project = makeBaseProject();
    const fullProposal = makeMixedProposal(project);
    const part = partitionProposalByAuthorization({
      project,
      proposal: fullProposal,
    });
    expect(part.ok).toBe(true);
    if (!part.ok) return;

    const mem = makeMemoryStorage();
    // Simulate step 1 (backup written) + step 2 (rebound held at v2 written),
    // then crash BEFORE step 3 (project still at v1!).
    expect(saveProposalBackupForProject(project.id, fullProposal, mem)).toBe(true);
    const reboundLike: ChangeProposal = {
      ...part.value.heldProposal!,
      baseVersion: project.version + 1,
    };
    expect(saveHeldProposalForProject(project.id, reboundLike, mem).ok).toBe(true);

    // Reload when project is still at v1: MUST recover the full original proposal.
    const recoveredAtV1 = recoverHeldProposalForProject(project.id, 1, mem);
    expect(recoveredAtV1?.id).toBe(fullProposal.id);
    expect(recoveredAtV1?.changes.length).toBe(fullProposal.changes.length);

    // If project DID commit to v2 before crash cleared backup: MUST return held v2 proposal.
    const recoveredAtV2 = recoverHeldProposalForProject(project.id, 2, mem);
    expect(recoveredAtV2?.id).toBe(reboundLike.id);
    expect(recoveredAtV2?.baseVersion).toBe(2);
  });
});
