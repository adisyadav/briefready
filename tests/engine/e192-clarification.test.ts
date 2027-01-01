import { describe, expect, it } from "vitest";
import type { ProjectState } from "@/lib/contracts";
import { getMissingTemplates } from "@/lib/engine/gaps";
import { getComposableCapabilityTemplates } from "@/lib/engine/templates/domains";

function makeProject(
  text: string,
  overrides: Partial<ProjectState> = {}
): ProjectState {
  return {
    schemaVersion: 1,
    id: "proj_e192",
    title: "Test Project",
    version: 1,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
    sources: [
      {
        id: "src_1",
        kind: "initial",
        text,
        createdAt: "2027-01-01T00:00:00.000Z",
        sequence: 1,
      },
    ],
    items: [],
    decisions: [],
    dependencies: [],
    recommendations: [],
    reviewFlags: [],
    revisions: [],
    ...overrides,
  };
}

describe("E19.2 composable capability templates and clarification intelligence", () => {
  it("adds copywriting, analytics, and e-commerce templates based on project capabilities", () => {
    const copyKeys = getComposableCapabilityTemplates(
      "Need a landing page copy rewrite for B2B buyers."
    ).map((t) => t.key);
    expect(copyKeys).toContain("copy.brand_voice");
    expect(copyKeys).toContain("copy.audience");
    expect(copyKeys).toContain("copy.revision_rounds");

    const analyticsKeys = getComposableCapabilityTemplates(
      "Build a Power BI reporting dashboard backed by Snowflake."
    ).map((t) => t.key);
    expect(analyticsKeys).toContain("analytics.refresh_cadence");
    expect(analyticsKeys).toContain("analytics.access_control");
    expect(analyticsKeys).toContain("analytics.history_window");

    const ecommerceKeys = getComposableCapabilityTemplates(
      "Set up a Shopify store with 120 SKUs and checkout."
    ).map((t) => t.key);
    expect(ecommerceKeys).toContain("ecommerce.tax_shipping");
    expect(ecommerceKeys).toContain("ecommerce.catalog_data");
  });

  it("ignores negated capability mentions", () => {
    const keys = getComposableCapabilityTemplates(
      "Static brochure website. No copywriting, without Shopify, skip Power BI dashboard."
    ).map((t) => t.key);
    expect(keys).toEqual([]);
  });

  it("suppresses capability templates only when covered by active confirmed items with evidence", () => {
    const project = makeProject(
      "Power BI analytics dashboard with daily data refresh and Shopify checkout.",
      {
        items: [
          {
            id: "item_refresh",
            title: "Daily pull",
            description: "Dashboard data refresh runs daily at 7 AM.",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "src_1", quote: "daily data refresh", start: 34, end: 52 }],
            linkedDecisionIds: [],
          },
          {
            id: "item_tax",
            title: "Tax setup",
            description: "GST and shipping rules maybe needed later.",
            provenance: "client-quoted",
            commitment: "tentative",
            specStatus: "under-specified",
            lifecycle: "active",
            reviewStatus: "pending",
            evidence: [{ sourceId: "src_1", quote: "Shopify checkout", start: 57, end: 73 }],
            linkedDecisionIds: [],
          },
        ],
      }
    );

    const missingKeys = getMissingTemplates(project).map((t) => t.key);
    expect(missingKeys).not.toContain("analytics.refresh_cadence");
    expect(missingKeys).toContain("analytics.access_control");
    // Tentative tax item must NOT suppress ecommerce.tax_shipping.
    expect(missingKeys).toContain("ecommerce.tax_shipping");
  });

  it("deduplicates templates and skips templates already covered by existing decisions", () => {
    const project = makeProject(
      "Build a Power BI reporting dashboard with website copy rewrite.",
      {
        decisions: [
          {
            id: "dec_ai_tone",
            title: "Brand voice selection",
            question: "What tone should the copy use?",
            origin: "ambiguity",
            impact: "effort-shaping",
            status: "open",
            answer: null,
            options: [],
            linkedItemIds: [],
            evidence: [],
          },
        ],
      }
    );

    const keys = getMissingTemplates(project).map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain("copy.brand_voice");
  });

  it("does not suppress general.deliverables solely because two or more confirmed items exist", () => {
    const project = makeProject("Help us plan a cross-functional launch.", {
      items: [
        {
          id: "i1",
          title: "Launch checklist",
          description: "Initial task checklist.",
          provenance: "client-quoted",
          commitment: "confirmed",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "reviewed",
          evidence: [{ sourceId: "src_1", quote: "plan", start: 8, end: 12 }],
          linkedDecisionIds: [],
        },
        {
          id: "i2",
          title: "Stakeholder review",
          description: "Review call with team.",
          provenance: "client-quoted",
          commitment: "confirmed",
          specStatus: "actionable",
          lifecycle: "active",
          reviewStatus: "reviewed",
          evidence: [{ sourceId: "src_1", quote: "launch", start: 32, end: 38 }],
          linkedDecisionIds: [],
        },
      ],
    });

    const keys = getMissingTemplates(project).map((t) => t.key);
    expect(keys).toContain("general.deliverables");
  });

  it("suppresses analytics.refresh_cadence for daily shipment reporting and copy.audience for explicit non-TBD audience statements", () => {
    const analyticsProject = makeProject(
      "Build a Power BI dashboard that pulls daily shipment data from Snowflake.",
      {
        items: [
          {
            id: "item_daily",
            title: "Pull daily shipment data from Snowflake database",
            description: "",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "src_1", quote: "daily shipment data", start: 38, end: 57 }],
            linkedDecisionIds: [],
          },
        ],
      }
    );
    expect(getMissingTemplates(analyticsProject).map((t) => t.key)).not.toContain(
      "analytics.refresh_cadence"
    );

    const copyExplicit = makeProject(
      "Copy rewrite for our SaaS pricing page. Target audience is HR directors and CFOs."
    );
    expect(getMissingTemplates(copyExplicit).map((t) => t.key)).not.toContain(
      "copy.audience"
    );

    const copyTbd = makeProject(
      "Copy rewrite for our SaaS pricing page. Target audience is still TBD."
    );
    expect(getMissingTemplates(copyTbd).map((t) => t.key)).toContain(
      "copy.audience"
    );
  });

  it("suppresses analytics.history_window when an active confirmed item specifies the historical range", () => {
    const project = makeProject(
      "Power BI analytics dashboard with last 12 months of historical data.",
      {
        items: [
          {
            id: "item_hist",
            title: "Historical backfill",
            description: "Load last 12 months of shipment history.",
            provenance: "client-quoted",
            commitment: "confirmed",
            specStatus: "actionable",
            lifecycle: "active",
            reviewStatus: "reviewed",
            evidence: [{ sourceId: "src_1", quote: "last 12 months", start: 34, end: 48 }],
            linkedDecisionIds: [],
          },
        ],
      }
    );
    expect(getMissingTemplates(project).map((t) => t.key)).not.toContain(
      "analytics.history_window"
    );
  });
});
