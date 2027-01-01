import type { DecisionTemplate, ProjectDomain } from "./types";

const DOMAIN_PATTERNS: ReadonlyArray<{
  domain: Exclude<ProjectDomain, "general">;
  pattern: RegExp;
}> = [
  {
    domain: "website",
    pattern:
      /\b(?:web\s*site|web\s*app|landing\s+page|online\s+store|e-?commerce|restaurant\s+site|online\s+menu|booking\s+form)\b/i,
  },
  {
    domain: "design",
    pattern:
      /\b(?:logo|brand\s+identity|branding|visual\s+identity|business\s+card|flyer|poster|brochure|packaging|box\s+sleeve|label\s+design|front\/back\s+labels?|social\s+media\s+graphics|instagram\s+posts?|static\s+designs?|catalog(?:ue)?\s+pdf|wedding\s+invite|digital\s+invite|print\s+layout|pitch\s+deck)\b/i,
  },
  {
    domain: "video",
    pattern:
      /\b(?:video\s+edit(?:ing)?|reel(?:s)?|short-?form\s+video|youtube\s+video|raw\s+footage|promo\s+video|motion\s+graphics|documentary)\b/i,
  },
];

// Strip clearly negated phrases/clauses so excluded mentions (e.g., "no promo video",
// "Reel editing abhi nahi chahiye") do not determine project domain.
const NEGATED_ENGLISH_CLAUSE_RE =
  /\b(?:no|not|without|don'?t\s+need|do\s+not\s+need|doesn'?t\s+need|skip|exclude[ds]?|avoid)\b[^.!?\n,;]{0,40}/gi;
const NEGATED_HINGLISH_CLAUSE_RE =
  /[^.!?\n,;]{0,40}\b(?:abhi\s+)?(?:nahi|nhi|na)\s+chahiye\b|[^.!?\n,;]{0,40}\brehne\s+do\b/gi;

function stripNegatedDomainMentions(text: string): string {
  return text
    .replace(NEGATED_HINGLISH_CLAUSE_RE, " ")
    .replace(NEGATED_ENGLISH_CLAUSE_RE, " ");
}

/**
 * Conservatively infers a project domain from non-excluded project text.
 * Ignores clearly negated English and bounded Hinglish exclusion phrases.
 * Returns `"general"` when no domain matches unambiguously.
 */
export function inferProjectDomain(text: string): ProjectDomain {
  const cleaned = stripNegatedDomainMentions(text);
  const matches = DOMAIN_PATTERNS.filter(({ pattern }) => pattern.test(cleaned));
  if (matches.length === 1) {
    return matches[0]!.domain;
  }
  return "general";
}

export const WEBSITE_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "website.ordering_method",
    title: "Food or product ordering method",
    question:
      "How will customers complete orders (for example, online payment checkout, WhatsApp ordering, or phone call)?",
    impact: "quote-blocking",
    options: [
      { label: "Online payment checkout" },
      { label: "WhatsApp ordering" },
      { label: "Phone call / inquiry" },
    ],
    coveredBy: /\b(?:order(?:ing)?|checkout|whatsapp|payment\s+method)\b/i,
    contextRequired:
      /\b(?:food\s+order(?:ing)?|order(?:ing)?\s+food|online\s+order(?:ing)?|takeaway|place\s+(?:an?\s+)?orders?|delivery\s+order|shopping\s+cart|checkout)\b/i,
  },
  {
    key: "website.auth_roles",
    title: "User accounts and access roles",
    question:
      "Which user roles need login access, and what can each role do after signing in?",
    impact: "effort-shaping",
    options: [
      { label: "Single customer role" },
      { label: "Customer and admin roles" },
      { label: "Multiple custom roles" },
    ],
    coveredBy: /\b(?:login|sign[- ]?in|auth(?:entication)?|user\s+roles?|accounts?)\b/i,
    contextRequired:
      /\b(?:login|sign[- ]?in|auth(?:entication)?|user\s+accounts?|member(?:ship)?\s+portal|dashboard)\b/i,
  },
  {
    key: "website.cms_updates",
    title: "Content update workflow",
    question:
      "Will you update site content yourself through an admin/CMS panel, or send updates to the builder?",
    impact: "effort-shaping",
    options: [
      { label: "Self-managed CMS / admin panel" },
      { label: "Builder-managed updates" },
    ],
    coveredBy: /\b(?:cms|admin\s+panel|content\s+update|edit\s+content|self[- ]?managed)\b/i,
    contextRequired:
      /\b(?:cms|blog|admin\s+panel|self[- ]?edit|update\s+the\s+menu|manage\s+content)\b/i,
  },
  {
    key: "website.content_source",
    title: "Copy and media ownership",
    question: "Who will provide the final website copy and visual assets?",
    impact: "effort-shaping",
    options: [
      { label: "Client provides final assets" },
      { label: "Builder sources/writes assets" },
      { label: "Shared responsibility" },
    ],
    coveredBy: /\b(?:copy|photos?|photography|media|assets?|content\s+source|provide\s+text)\b/i,
  },
  {
    key: "website.hosting_domain",
    title: "Domain and hosting setup",
    question: "Do you already own a domain and hosting account?",
    impact: "detail",
    options: [
      { label: "Client already has domain and hosting" },
      { label: "Builder sets up hosting" },
    ],
    coveredBy: /\b(?:domain|hosting|deployment|dns|server)\b/i,
  },
];

export const DESIGN_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "design.deliverable_formats",
    title: "Final deliverable file formats",
    question: "Which final deliverable package do you need?",
    impact: "effort-shaping",
    options: [
      { label: "Digital package (SVG, PNG)" },
      { label: "Digital plus editable source files" },
    ],
    coveredBy: /\b(?:file\s+formats?|svg|png|eps|source\s+files?|deliverable\s+formats?)\b/i,
  },
  {
    key: "design.revision_rounds",
    title: "Revision limits",
    question: "How many revision rounds should be included in scope?",
    impact: "effort-shaping",
    options: [
      { label: "2 revision rounds" },
      { label: "3 revision rounds" },
    ],
    coveredBy: /\b(?:revision|iteration|feedback\s+round)\b/i,
  },
  {
    key: "design.initial_concepts",
    title: "Initial concept count",
    question: "How many initial design concepts should be presented?",
    impact: "effort-shaping",
    options: [
      { label: "2 initial concepts" },
      { label: "3 initial concepts" },
    ],
    coveredBy: /\b(?:initial\s+concepts?|concepts?|directions?)\b/i,
    contextRequired: /\b(?:logo|brand\s+identity|visual\s+identity|concept)\b/i,
  },
  {
    key: "design.print_specs",
    title: "Print-production specifications",
    question:
      "What print specifications are required (dimensions, bleed, CMYK color profile, paper stock)?",
    impact: "effort-shaping",
    options: [
      { label: "Standard CMYK print-ready PDF" },
      { label: "Custom printer specifications" },
    ],
    coveredBy: /\b(?:print\s+spec|cmyk|bleed|dpi|printer\s+requirements?)\b/i,
    contextRequired:
      /\b(?:print(?:ed|ing)?|business\s+cards?|packaging|brochures?|flyers?|posters?|signage|merch)\b/i,
    excludedBy:
      /\b(?:digital[- ]?only|web[- ]?only|no\s+print(?:ing)?|online[- ]?only)\b/i,
  },
  {
    key: "design.brand_guidelines",
    title: "Brand usage guidelines",
    question:
      "Should the project include a brand guidelines document covering colors, typography, and logo spacing?",
    impact: "detail",
    options: [
      { label: "One-page style sheet" },
      { label: "Full brand guidelines" },
      { label: "Logo files only" },
    ],
    coveredBy: /\b(?:brand\s+guide|style\s+guide|typography|color\s+palette|usage\s+rules?)\b/i,
    contextRequired: /\b(?:brand\s+identity|brand\s+guide|style\s+guide|palette|typography)\b/i,
  },
];

export const VIDEO_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "video.revision_rounds",
    title: "Video revision limits",
    question:
      "How many rounds of editing revisions are included in the quoted scope?",
    impact: "effort-shaping",
    options: [
      { label: "1 revision round" },
      { label: "2 revision rounds" },
      { label: "3 revision rounds" },
    ],
    coveredBy: /\b(?:revisions?|feedback\s+rounds?|re-?edits?|changes?\s+included)\b/i,
  },
  {
    key: "video.footage_ownership",
    title: "Footage and asset ownership",
    question: "Who will supply the raw footage and music assets?",
    impact: "quote-blocking",
    options: [
      { label: "Client supplies raw footage and music" },
      { label: "Editor sources licensed stock/music" },
      { label: "Mixed responsibility" },
    ],
    coveredBy: /\b(?:raw\s+footage|footage\s+ownership|stock|assets?)\b/i,
  },
  {
    key: "video.licensing_ownership",
    title: "Usage license ownership",
    question: "Who will hold the usage licenses for music or stock assets?",
    impact: "quote-blocking",
    options: [
      { label: "Client holds usage licenses" },
      { label: "Editor purchases commercial licenses" },
    ],
    coveredBy: /\b(?:usage\s+licen[sc]e|music\s+licen[sc]e|stock\s+licen[sc]e|licensing)\b/i,
    contextRequired: /\b(?:stock|music|third[- ]?party|licen[sc]e|royalty)\b/i,
  },
  {
    key: "video.turnaround",
    title: "Turnaround and delivery schedule",
    question:
      "What is the expected turnaround time for the first cut and final delivery?",
    impact: "quote-blocking",
    options: [
      { label: "Standard (5–7 business days)" },
      { label: "Rush (48–72 hours)" },
      { label: "Milestone schedule" },
    ],
    coveredBy: /\b(?:turnaround|deadline|delivery\s+date|first\s+cut|timeline|schedule)\b/i,
  },
  {
    key: "video.aspect_ratios",
    title: "Output aspect ratios",
    question: "Which output aspect ratio is required for delivery?",
    impact: "detail",
    options: [
      { label: "16:9 horizontal" },
      { label: "9:16 vertical" },
      { label: "Both 16:9 and 9:16" },
    ],
    coveredBy: /\b(?:aspect\s+ratio|16:9|9:16|vertical|horizontal)\b/i,
  },
  {
    key: "video.resolution",
    title: "Output resolution",
    question: "Which output resolution is required for delivery?",
    impact: "detail",
    options: [
      { label: "1080p HD" },
      { label: "4K UHD" },
    ],
    coveredBy: /\b(?:4k|1080p|uhd|resolution)\b/i,
    contextRequired: /\b(?:4k|1080p|uhd|hd|resolution|youtube|cinema|broadcast)\b/i,
  },
];

export const DEADLINE_TEMPLATE: DecisionTemplate = {
  key: "general.deadline",
  title: "Target timeline and deadline",
  question: "What is the target completion date or launch deadline?",
  impact: "quote-blocking",
  options: [],
  coveredBy:
    /\b(?:deadline|timeline|launch\s+date|due\s+date|turnaround|schedule|delivery\s+date|target\s+date)\b/i,
};

export const BUDGET_TEMPLATE: DecisionTemplate = {
  key: "general.budget",
  title: "Budget boundaries",
  question: "What is the target budget range or cap for this project?",
  impact: "effort-shaping",
  options: [],
  coveredBy:
    /\b(?:budget|cost|price\s+range|quote\s+cap|investment|pricing\s+limit)\b/i,
};

export const GENERAL_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "general.deliverables",
    title: "Final deliverables list",
    question:
      "What exact final deliverables must be handed over for the project to be complete?",
    impact: "quote-blocking",
    options: [],
    coveredBy: /\b(?:deliverables?|handover|final\s+outputs?|scope\s+items?)\b/i,
  },
  DEADLINE_TEMPLATE,
  BUDGET_TEMPLATE,
  {
    key: "general.responsibilities",
    title: "Client responsibilities",
    question: "Which client inputs are required before work can be finalized?",
    impact: "effort-shaping",
    options: [],
    coveredBy: /\b(?:client\s+inputs?|client\s+provides|responsibilit|who\s+will|owner(?:ship)?)\b/i,
  },
  {
    key: "general.builder_responsibilities",
    title: "Builder responsibilities",
    question: "Which delivery or approval tasks are the builder's responsibility?",
    impact: "effort-shaping",
    options: [],
    coveredBy: /\b(?:builder\s+responsibilit|handoff\s+tasks?|approval\s+tasks?|who\s+will\s+handle)\b/i,
  },
  {
    key: "general.acceptance",
    title: "Acceptance criteria",
    question:
      "How will we confirm that each deliverable meets expectations before sign-off?",
    impact: "detail",
    options: [],
    coveredBy: /\b(?:acceptance|sign[- ]?off|approval\s+criteria|definition\s+of\s+done)\b/i,
  },
];

export const COPYWRITING_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "copy.brand_voice",
    title: "Tone and brand voice",
    question: "What tone or brand voice should the copy follow (for example, formal, conversational, technical, or bold)?",
    impact: "effort-shaping",
    options: [
      { label: "Formal / executive" },
      { label: "Conversational / friendly" },
      { label: "Technical / concise" },
    ],
    coveredBy: /\b(?:tone|voice|brand\s+voice|writing\s+style|copy\s+style)\b/i,
  },
  {
    key: "copy.audience",
    title: "Target audience",
    question: "Who is the primary target audience for this copy?",
    impact: "effort-shaping",
    options: [],
    coveredBy: /\b(?:target\s+audience|audience|reader|persona|buyer|decision[- ]maker)\b/i,
  },
  {
    key: "copy.revision_rounds",
    title: "Copy revision limits",
    question: "How many rounds of copy revisions are included in scope?",
    impact: "effort-shaping",
    options: [
      { label: "1 revision round" },
      { label: "2 revision rounds" },
      { label: "3 revision rounds" },
    ],
    coveredBy: /\b(?:revisions?|feedback\s+rounds?|edits?\s+included)\b/i,
  },
];

export const ANALYTICS_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "analytics.refresh_cadence",
    title: "Data refresh schedule",
    question: "How frequently should dashboard data refresh (real-time, hourly, daily, or manual)?",
    impact: "effort-shaping",
    options: [
      { label: "Daily refresh" },
      { label: "Hourly refresh" },
      { label: "Real-time / streaming" },
    ],
    coveredBy:
      /\b(?:refresh|sync\s+schedule|cadence|daily\s+pull|pull\s+daily|real[- ]?time|(?:daily|hourly|weekly|monthly)\s+(?:shipment|sales|data|report|sync|update|pull|load))\b/i,
  },
  {
    key: "analytics.access_control",
    title: "Dashboard access and permissions",
    question: "Who should have access to the dashboard, and is role-based or row-level security required?",
    impact: "effort-shaping",
    options: [
      { label: "Shared view for all users" },
      { label: "Role-based / row-level access" },
    ],
    coveredBy: /\b(?:row[- ]level|rls|access\s+control|permissions?|regional\s+managers?)\b/i,
  },
  {
    key: "analytics.history_window",
    title: "Historical data range",
    question: "How much historical data should be loaded into the dashboard initially?",
    impact: "detail",
    options: [
      { label: "Current period only" },
      { label: "Last 12 months" },
      { label: "Full available history" },
    ],
    coveredBy: /\b(?:historical|history\s+window|backfill|lookback|past\s+\d+\s+(?:months?|years?))\b/i,
  },
];

export const ECOMMERCE_TEMPLATES: readonly DecisionTemplate[] = [
  {
    key: "ecommerce.tax_shipping",
    title: "Tax and shipping rules",
    question: "Are tax rules and shipping rates already configured, or should they be set up as part of scope?",
    impact: "effort-shaping",
    options: [
      { label: "Already configured / client provides" },
      { label: "Builder configures tax and shipping" },
    ],
    coveredBy: /\b(?:tax|gst|shipping|delivery\s+rate|shiprocket|courier)\b/i,
  },
  {
    key: "ecommerce.catalog_data",
    title: "Product catalog data source",
    question: "Who will provide the cleaned product catalog (titles, prices, variants, and images)?",
    impact: "effort-shaping",
    options: [
      { label: "Client provides final CSV/sheet" },
      { label: "Builder migrates/cleans catalog" },
    ],
    coveredBy: /\b(?:catalog\s+data|csv|product\s+images?|sku\s+list|product\s+upload|migration)\b/i,
  },
];

const CAPABILITY_PATTERNS: ReadonlyArray<{
  templates: readonly DecisionTemplate[];
  pattern: RegExp;
}> = [
  {
    templates: COPYWRITING_TEMPLATES,
    pattern: /\b(?:copywriting|copy\s+rewrite|website\s+copy|sales\s+copy|landing\s+page\s+copy|brand\s+messaging)\b/i,
  },
  {
    templates: ANALYTICS_TEMPLATES,
    pattern: /\b(?:power\s*bi|tableau|looker|analytics\s+dashboard|bi\s+dashboard|reporting\s+dashboard|snowflake|data\s+warehouse)\b/i,
  },
  {
    templates: ECOMMERCE_TEMPLATES,
    pattern: /\b(?:shopify|woocommerce|e-?commerce|online\s+store|sku(?:s)?|checkout|product\s+catalog)\b/i,
  },
];

/**
 * Returns composable capability-specific templates matching non-excluded text.
 * Does not replace the primary `ProjectDomain` contract.
 */
export function getComposableCapabilityTemplates(
  text: string
): DecisionTemplate[] {
  const cleaned = stripNegatedDomainMentions(text);
  const out: DecisionTemplate[] = [];
  for (const cap of CAPABILITY_PATTERNS) {
    if (cap.pattern.test(cleaned)) {
      out.push(...cap.templates);
    }
  }
  return out;
}

export function getTemplatesForDomain(
  domain: ProjectDomain
): readonly DecisionTemplate[] {
  switch (domain) {
    case "website":
      return [...WEBSITE_TEMPLATES, DEADLINE_TEMPLATE, BUDGET_TEMPLATE];
    case "design":
      return [...DESIGN_TEMPLATES, DEADLINE_TEMPLATE, BUDGET_TEMPLATE];
    case "video":
      // Video already includes `video.turnaround`, which covers schedule/deadline.
      return [...VIDEO_TEMPLATES, BUDGET_TEMPLATE];
    case "general":
      return GENERAL_TEMPLATES;
  }
}
