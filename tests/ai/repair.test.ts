import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtractionDraft, ProjectState, ReplyDraft } from "@/lib/contracts";
import { groq } from "@/lib/ai/groq";
import { replyPrompt } from "@/lib/ai/prompts";
import {
  applyValidatedRepairs,
  collectInvalidExtractionCandidates,
  collectInvalidReplyCandidates,
  hasMinimalSemanticOverlap,
} from "@/lib/ai/repair";

function makeCompletionResponse(content: unknown, status = 200): Response {
  const payload = {
    choices: [
      {
        message: {
          content: typeof content === "string" ? content : JSON.stringify(content),
        },
      },
    ],
  };
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function baseExtractionDraft(evidenceQuotes: string[]): ExtractionDraft {
  return {
    projectTitle: "Analytics Dashboard",
    items: [
      {
        tempId: "item_1",
        title: "Daily sales refresh",
        description: "Dashboard refreshes sales metrics daily at 6 AM.",
        commitment: "confirmed",
        specStatus: "actionable",
        evidenceQuotes,
        linkedDecisionTempIds: [],
      },
    ],
    decisions: [],
    dependencies: [],
    recommendations: [],
  };
}

function baseProjectState(): ProjectState {
  return {
    schemaVersion: 1,
    id: "proj_1",
    title: "Restaurant Website",
    version: 1,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
    sources: [
      {
        id: "src_1",
        kind: "initial",
        text: "Need a website with budget ceiling of $5,000 maximum.",
        createdAt: "2027-01-01T00:00:00.000Z",
        sequence: 1,
      },
    ],
    items: [
      {
        id: "item_budget",
        title: "Project budget",
        description: "Maximum spend is $5,000 including tax.",
        provenance: "client-quoted",
        commitment: "confirmed",
        specStatus: "actionable",
        lifecycle: "active",
        reviewStatus: "reviewed",
        evidence: [
          {
            sourceId: "src_1",
            quote: "budget ceiling of $5,000 maximum",
            start: 20,
            end: 52,
          },
        ],
        linkedDecisionIds: [],
      },
    ],
    decisions: [
      {
        id: "dec_1",
        title: "Ordering flow",
        question: "How should orders be placed?",
        origin: "ambiguity",
        impact: "quote-blocking",
        status: "open",
        answer: null,
        options: [{ id: "opt_1", label: "WhatsApp" }],
        linkedItemIds: [],
        evidence: [],
      },
    ],
    dependencies: [],
    recommendations: [],
    reviewFlags: [],
    revisions: [],
  };
}

describe("E19.2 bounded evidence repair", () => {
  const originalEnvKey = process.env.GROQ_API_KEY;
  let fetchMock: ReturnType<typeof vi.fn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.GROQ_API_KEY = "test-key-not-real";
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalEnvKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = originalEnvKey;
    }
    vi.unstubAllGlobals();
    infoSpy.mockRestore();
  });

  it("makes zero extra repair calls and emits no repair audit on clean extractions", async () => {
    const sourceText = "Please build a dashboard with daily sales refresh at 6 AM.";
    fetchMock.mockResolvedValueOnce(
      makeCompletionResponse(baseExtractionDraft(["daily sales refresh at 6 AM"]))
    );

    const result = await groq.analyse({ text: sourceText });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.items[0]?.evidenceQuotes).toEqual(["daily sales refresh at 6 AM"]);
    expect(infoSpy).not.toHaveBeenCalled();
  });

  it("performs at most one repair call and accepts a verified, overlapping quote", async () => {
    const sourceText = "Please build a dashboard with daily sales refresh at 6 AM.";
    const brokenDraft = baseExtractionDraft(["daily sales ... at 6 AM"]);
    fetchMock
      .mockResolvedValueOnce(makeCompletionResponse(brokenDraft))
      .mockResolvedValueOnce(
        makeCompletionResponse({
          repairs: [
            {
              key: "item:item_1",
              evidenceQuotes: ["daily sales refresh at 6 AM"],
            },
          ],
        })
      );

    const result = await groq.analyse({ text: sourceText });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.items[0]?.evidenceQuotes).toEqual(["daily sales refresh at 6 AM"]);
    // Title/description/commitment semantics must remain untouched.
    expect(result.items[0]?.title).toBe("Daily sales refresh");
    expect(result.items[0]?.commitment).toBe("confirmed");
    expect(infoSpy).toHaveBeenCalledWith(
      "[briefready:ai-repair]",
      expect.objectContaining({
        attempted: true,
        repairedKeys: ["item:item_1"],
        rejectedKeys: [],
      })
    );
  });

  it("rejects irrelevant exact substrings that lack semantic overlap", () => {
    const sourceText = "Hi there, welcome aboard. Daily sales refresh at 6 AM.";
    const draft = baseExtractionDraft(["daily sales ... 6 AM"]);
    const candidates = collectInvalidExtractionCandidates(draft, sourceText);
    const { draft: next, audit } = applyValidatedRepairs(draft, sourceText, candidates, {
      repairs: [{ key: "item:item_1", evidenceQuotes: ["Hi there, welcome aboard"] }],
    });

    expect(hasMinimalSemanticOverlap("Daily sales refresh", "metrics daily", "Hi there, welcome aboard")).toBe(false);
    expect(next.items[0]?.evidenceQuotes).toEqual(["daily sales ... 6 AM"]);
    expect(audit.repairedKeys).toEqual([]);
    expect(audit.rejectedKeys).toEqual(["item:item_1"]);
  });

  it("rejects unknown keys and duplicate keys in repair responses", () => {
    const sourceText = "Daily sales refresh at 6 AM.";
    const draft = baseExtractionDraft(["daily ... refresh"]);
    const candidates = collectInvalidExtractionCandidates(draft, sourceText);
    const { draft: next, audit } = applyValidatedRepairs(draft, sourceText, candidates, {
      repairs: [
        { key: "item:unknown", evidenceQuotes: ["Daily sales refresh at 6 AM"] },
        { key: "item:item_1", evidenceQuotes: ["Daily sales refresh"] },
        { key: "item:item_1", evidenceQuotes: ["Daily sales refresh at 6 AM"] },
      ],
    });

    expect(next.items[0]?.evidenceQuotes).toEqual(["daily ... refresh"]);
    expect(audit.repairedKeys).toEqual([]);
    expect(audit.rejectedKeys).toEqual(["item:unknown", "item:item_1", "item:item_1"]);
  });

  it("rejects ambiguous case-only recovery matches during repair", () => {
    const sourceText = "Need Daily sales refresh. Also daily sales refresh later.";
    const draft = baseExtractionDraft(["daily ... later"]);
    const candidates = collectInvalidExtractionCandidates(draft, sourceText);
    const { draft: next, audit } = applyValidatedRepairs(draft, sourceText, candidates, {
      repairs: [{ key: "item:item_1", evidenceQuotes: ["DAILY SALES REFRESH"] }],
    });

    expect(next.items[0]?.evidenceQuotes).toEqual(["daily ... later"]);
    expect(audit.repairedKeys).toEqual([]);
    expect(audit.rejectedKeys).toEqual(["item:item_1"]);
  });

  it("falls back safely on malformed JSON or Zod-invalid repair responses", async () => {
    const sourceText = "Daily sales refresh at 6 AM.";
    const brokenDraft = baseExtractionDraft(["daily ... 6 AM"]);
    fetchMock
      .mockResolvedValueOnce(makeCompletionResponse(brokenDraft))
      .mockResolvedValueOnce(makeCompletionResponse("{not valid json"));

    const resultBadJson = await groq.analyse({ text: sourceText });
    expect(resultBadJson.items[0]?.evidenceQuotes).toEqual(["daily ... 6 AM"]);

    fetchMock
      .mockResolvedValueOnce(makeCompletionResponse(brokenDraft))
      .mockResolvedValueOnce(makeCompletionResponse({ wrongShape: true }));

    const resultBadZod = await groq.analyse({ text: sourceText });
    expect(resultBadZod.items[0]?.evidenceQuotes).toEqual(["daily ... 6 AM"]);
    expect(infoSpy).toHaveBeenCalledWith(
      "[briefready:ai-repair]",
      expect.objectContaining({
        attempted: true,
        skippedReason: "invalid-response",
      })
    );
  });

  it("falls back safely on HTTP 429 rate-limit and timeout errors during repair", async () => {
    const sourceText = "Daily sales refresh at 6 AM.";
    const brokenDraft = baseExtractionDraft(["daily ... 6 AM"]);

    fetchMock
      .mockResolvedValueOnce(makeCompletionResponse(brokenDraft))
      .mockResolvedValueOnce(makeCompletionResponse({}, 429));

    const result429 = await groq.analyse({ text: sourceText });
    expect(result429.items[0]?.evidenceQuotes).toEqual(["daily ... 6 AM"]);

    fetchMock
      .mockResolvedValueOnce(makeCompletionResponse(brokenDraft))
      .mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));

    const resultTimeout = await groq.analyse({ text: sourceText });
    expect(resultTimeout.items[0]?.evidenceQuotes).toEqual(["daily ... 6 AM"]);
    expect(infoSpy).toHaveBeenCalledWith(
      "[briefready:ai-repair]",
      expect.objectContaining({
        attempted: true,
        skippedReason: "provider-error",
      })
    );
  });

  it("skips repair when remaining request deadline is below minimum budget", async () => {
    const sourceText = "Daily sales refresh at 6 AM.";
    const brokenDraft = baseExtractionDraft(["daily ... 6 AM"]);
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy
      .mockReturnValueOnce(0) // deadlineMs = 25_000
      .mockReturnValueOnce(24_000); // remainingMs = 1_000 < 2_500

    fetchMock.mockResolvedValueOnce(makeCompletionResponse(brokenDraft));

    try {
      const result = await groq.analyse({ text: sourceText });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.items[0]?.evidenceQuotes).toEqual(["daily ... 6 AM"]);
      expect(infoSpy).toHaveBeenCalledWith(
        "[briefready:ai-repair]",
        expect.objectContaining({
          attempted: false,
          skippedReason: "budget-time",
        })
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("never collects or mutates decisionResolutions during reply repair", async () => {
    const replyText = "Yes, WhatsApp ordering works and please add invoice export.";
    const replyDraft: ReplyDraft = {
      summary: "Confirmed ordering flow and added invoice export.",
      newItems: [
        {
          tempId: "new_1",
          title: "Invoice export",
          description: "Allow exporting invoices as PDF.",
          commitment: "confirmed",
          specStatus: "actionable",
          evidenceQuotes: ["add ... export"],
          linkedDecisionTempIds: [],
        },
      ],
      itemUpdates: [],
      decisionResolutions: [
        {
          targetDecisionId: "dec_1",
          selectedOptionId: "opt_1",
          customAnswerText: null,
          evidenceQuotes: ["broken ... quote"],
        },
      ],
      newDecisions: [],
      newRecommendations: [],
    };

    const candidates = collectInvalidReplyCandidates(replyDraft, replyText);
    expect(candidates.map((c) => c.key)).toEqual(["newItem:new_1"]);

    fetchMock
      .mockResolvedValueOnce(makeCompletionResponse(replyDraft))
      .mockResolvedValueOnce(
        makeCompletionResponse({
          repairs: [
            {
              key: "newItem:new_1",
              evidenceQuotes: ["please add invoice export"],
            },
            {
              key: "decisionResolution:dec_1",
              evidenceQuotes: ["Yes, WhatsApp ordering works"],
            },
          ],
        })
      );

    const result = await groq.reply({ project: baseProjectState(), reply: replyText });
    expect(result.newItems[0]?.evidenceQuotes).toEqual(["please add invoice export"]);
    // decisionResolution quote MUST remain untouched.
    expect(result.decisionResolutions[0]?.evidenceQuotes).toEqual(["broken ... quote"]);
  });

  it("includes authoritative non-empty item descriptions in replyPrompt", () => {
    const prompt = replyPrompt(baseProjectState(), "Keep the budget ceiling.");
    expect(prompt.user).toContain("Maximum spend is $5,000 including tax.");
  });

  it("rejects overlapping but contradictory polarity quotations", () => {
    const sourceText = "Please do not include daily sales refresh in phase one.";
    const draft = baseExtractionDraft(["daily ... refresh"]);
    const candidates = collectInvalidExtractionCandidates(draft, sourceText);
    const { draft: next, audit } = applyValidatedRepairs(draft, sourceText, candidates, {
      repairs: [{ key: "item:item_1", evidenceQuotes: ["do not include daily sales refresh"] }],
    });

    expect(next.items[0]?.evidenceQuotes).toEqual(["daily ... refresh"]);
    expect(audit.rejectedKeys).toEqual(["item:item_1"]);
  });

  it("rejects mismatched amounts, quantities, dates, and named entities", () => {
    // Mismatched amount
    const amountSource = "Budget cap is $8,000 for the build.";
    const amountDraft: ExtractionDraft = {
      projectTitle: "Build",
      items: [
        {
          tempId: "i_amt",
          title: "Budget is $5,000",
          description: "Project budget cap of $5,000.",
          commitment: "confirmed",
          specStatus: "actionable",
          evidenceQuotes: ["Budget ... $5,000"],
          linkedDecisionTempIds: [],
        },
      ],
      decisions: [],
      dependencies: [],
      recommendations: [],
    };
    const amtRes = applyValidatedRepairs(
      amountDraft,
      amountSource,
      collectInvalidExtractionCandidates(amountDraft, amountSource),
      { repairs: [{ key: "item:i_amt", evidenceQuotes: ["Budget cap is $8,000"] }] }
    );
    expect(amtRes.audit.rejectedKeys).toEqual(["item:i_amt"]);

    // Mismatched month/date
    const dateSource = "Target launch date is August 15 for the campaign.";
    const dateDraft: ExtractionDraft = {
      projectTitle: "Campaign",
      items: [
        {
          tempId: "i_date",
          title: "Launch date is July 15",
          description: "Target launch date July 15.",
          commitment: "confirmed",
          specStatus: "actionable",
          evidenceQuotes: ["launch ... July"],
          linkedDecisionTempIds: [],
        },
      ],
      decisions: [],
      dependencies: [],
      recommendations: [],
    };
    const dateRes = applyValidatedRepairs(
      dateDraft,
      dateSource,
      collectInvalidExtractionCandidates(dateDraft, dateSource),
      { repairs: [{ key: "item:i_date", evidenceQuotes: ["Target launch date is August 15"] }] }
    );
    expect(dateRes.audit.rejectedKeys).toEqual(["item:i_date"]);

    // Mismatched named entity
    const entitySource = "Our shipment data lives in PostgreSQL right now.";
    const entityDraft: ExtractionDraft = {
      projectTitle: "Analytics",
      items: [
        {
          tempId: "i_ent",
          title: "Pull data from Snowflake",
          description: "Pull shipment data from Snowflake.",
          commitment: "confirmed",
          specStatus: "actionable",
          evidenceQuotes: ["data ... Snowflake"],
          linkedDecisionTempIds: [],
        },
      ],
      decisions: [],
      dependencies: [],
      recommendations: [],
    };
    const entRes = applyValidatedRepairs(
      entityDraft,
      entitySource,
      collectInvalidExtractionCandidates(entityDraft, entitySource),
      { repairs: [{ key: "item:i_ent", evidenceQuotes: ["shipment data lives in PostgreSQL"] }] }
    );
    expect(entRes.audit.rejectedKeys).toEqual(["item:i_ent"]);
  });

  it("rejects tentative or conditional evidence supporting a confirmed candidate", () => {
    const sourceText = "Maybe we can add daily sales refresh if budget allows.";
    const draft = baseExtractionDraft(["daily ... refresh"]);
    const { draft: next, audit } = applyValidatedRepairs(
      draft,
      sourceText,
      collectInvalidExtractionCandidates(draft, sourceText),
      { repairs: [{ key: "item:item_1", evidenceQuotes: ["add daily sales refresh"] }] }
    );

    expect(next.items[0]?.evidenceQuotes).toEqual(["daily ... refresh"]);
    expect(audit.rejectedKeys).toEqual(["item:item_1"]);
  });

  it("rejects repaired quotes that omit material restrictions or qualifiers in the source sentence", () => {
    const sourceText = "Daily sales refresh runs at 6 AM only for regional managers.";
    const draft = baseExtractionDraft(["daily ... 6 AM"]);
    const { draft: next, audit } = applyValidatedRepairs(
      draft,
      sourceText,
      collectInvalidExtractionCandidates(draft, sourceText),
      { repairs: [{ key: "item:item_1", evidenceQuotes: ["Daily sales refresh runs at 6 AM"] }] }
    );

    expect(next.items[0]?.evidenceQuotes).toEqual(["daily ... 6 AM"]);
    expect(audit.rejectedKeys).toEqual(["item:item_1"]);
  });
});
