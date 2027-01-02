import type { Decision, DetectedGap, ProjectState } from "@/lib/contracts";
import {
  isDecisionRelevantToCurrentScope,
  prioritizeDecisions,
} from "./scopeguard";
import {
  getComposableCapabilityTemplates,
  getTemplatesForDomain,
  inferProjectDomain,
} from "./templates/domains";
import type { DecisionTemplate } from "./templates/types";

function projectContextText(project: ProjectState): string {
  const parts: string[] = [project.title];
  for (const item of project.items) {
    if (item.lifecycle !== "superseded" && item.commitment !== "excluded") {
      parts.push(item.title, item.description);
    }
  }
  // Include source text for context-gated templates; domain inference strips
  // negated English and bounded Hinglish phrases internally.
  for (const source of project.sources) {
    parts.push(source.text);
  }
  return parts.join("\n");
}

function decisionCoveredByExisting(
  template: DecisionTemplate,
  decisions: readonly Decision[]
): boolean {
  return decisions.some((decision) => {
    if (decision.id === template.key) return true;
    const text = `${decision.title} ${decision.question}`;
    return template.coveredBy.test(text);
  });
}

const CONCRETE_DATE_OR_DURATION =
  /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:business\s+)?(?:days?|weeks?|months?|din|hafte?|mahine?)|fortnight)\b/i;
const DEADLINE_CUE =
  /\b(?:deadline|timeline|launch(?:\s+date)?|due(?:\s+date)?|deliver(?:y|able)?\s+(?:date|by)|turnaround|complete(?:d|ion)?\s+by)\b/i;
const VAGUE_DEADLINE = /\b(?:asap|as\s+soon\s+as\s+possible|soon|tbd|flexible)\b/i;

const BUDGET_CUE =
  /\b(?:budget|price\s+cap|fixed\s+price|quote\s+cap|max(?:imum)?\s+spend|cost\s+cap)\b/i;
const CURRENCY_PREFIX = /(?:[\$£€₹]|\b(?:inr|usd|eur|gbp|rs\.?))/i;
const CURRENCY_SUFFIX = /\b(?:inr|usd|eur|gbp|rs\.?|dollars?|rupees?)\b/i;
const MAGNITUDE = /(?:k|m|lakhs?|lacs?)/i;
const NUMBER_PART = /\d[\d,]*(?:\.\d+)?/;
const MONEY_AMOUNT = new RegExp(
  `(?:${CURRENCY_PREFIX.source}\\s*${NUMBER_PART.source}(?:\\s*${MAGNITUDE.source}\\b)?|${NUMBER_PART.source}(?:\\s*${MAGNITUDE.source})?\\s*${CURRENCY_SUFFIX.source})`,
  "gi"
);
const APPROX_OR_FLEX_MARKER =
  /\b(?:around|approx(?:imately)?|roughly|about|maybe|est(?:imated)?\.?|may\s+increase|might\s+increase|could\s+increase|stretch|flexible|can\s+go\s+up|open\s+to\s+more)\b|~/i;
const HISTORICAL_OR_NEGATED_BUDGET =
  /\b(?:was|previously|used\s+to\s+be|no\s+longer|not\s+decided|undecided|tbd)\b/i;

function itemText(item: ProjectState["items"][number]): string {
  return `${item.title} ${item.description}`;
}

function itemTextWithEvidence(item: ProjectState["items"][number]): string {
  const quotes = item.evidence.map((ev) => ev.quote).join(" ");
  return `${item.title} ${item.description} ${quotes}`;
}

function isEstablishedConfirmedItem(
  item: ProjectState["items"][number]
): boolean {
  return (
    item.lifecycle === "active" &&
    item.commitment === "confirmed" &&
    item.specStatus === "actionable" &&
    item.evidence.length > 0
  );
}

const BARE_BUDGET_AMOUNT =
  /\bbudget\b[^.!?\n]{0,20}?(\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|lakhs?|lacs?))?)\b/gi;

function extractMoneyAmounts(text: string): string[] {
  const matches = text.match(MONEY_AMOUNT) ?? [];
  const results = matches.map((m) => m.toLowerCase().replace(/\s+/g, " ").trim());
  if (results.length > 0) return [...new Set(results)];
  const bare: string[] = [];
  for (const m of text.matchAll(BARE_BUDGET_AMOUNT)) {
    if (m[1]) bare.push(m[1].toLowerCase().replace(/\s+/g, " ").trim());
  }
  return [...new Set(bare)];
}

const EXPLICIT_ORDERING_METHOD =
  /\b(?:online\s+payment\s+checkout|online\s+checkout|website\s+checkout|in-?site\s+checkout|whatsapp\s+(?:ordering|orders?)|(?:orders?|bookings?)\s+(?:handled\s+)?(?:via|through|over|by)\s+(?:whatsapp|phone(?:\s+call)?|telephone|online\s+payment\s+checkout|online\s+checkout|website\s+checkout|email)|phone\s+call\s+order(?:ing)?|telephone\s+order(?:ing)?)\b/i;
const NEGATED_ORDERING_PHRASE =
  /\b(?:no|not|without|don'?t\s+need|exclude[ds]?)\s+(?:online\s+payment\s+checkout|online\s+checkout|website\s+checkout|whatsapp\s+(?:ordering|orders?)|phone(?:\s+call)?\s+order(?:ing)?)\b/i;
const HISTORICAL_OR_UNCERTAIN_ORDER =
  /\b(?:was|previously|used\s+to\s+be|maybe|might|considering|could)\b/i;

function hasEstablishedOrderingMethodInItems(project: ProjectState): boolean {
  return project.items.some((item) => {
    if (
      item.lifecycle !== "active" ||
      item.commitment !== "confirmed" ||
      item.evidence.length === 0
    ) {
      return false;
    }
    const text = itemText(item);
    if (!EXPLICIT_ORDERING_METHOD.test(text)) return false;
    if (NEGATED_ORDERING_PHRASE.test(text)) return false;
    if (HISTORICAL_OR_UNCERTAIN_ORDER.test(text)) return false;
    return true;
  });
}

function hasExplicitDeadlineInItems(project: ProjectState): boolean {
  return project.items.some((item) => {
    if (!isEstablishedConfirmedItem(item)) return false;
    const text = itemText(item);
    return (
      DEADLINE_CUE.test(text) &&
      CONCRETE_DATE_OR_DURATION.test(text) &&
      !VAGUE_DEADLINE.test(text)
    );
  });
}

type BudgetAssessment =
  | { status: "explicit" }
  | { status: "explicit-needs-details" }
  | { status: "conflict" }
  | { status: "approximate-or-flexible" }
  | { status: "missing" };

const SINGLE_ROLE_LOGIN = /\b(?:single[- ]user\s+login|single\s+login|only\s+one\s+user)\b/i;
const EXCLUDED_TEAM_ROLES = /\b(?:no|without|exclude[ds]?)\s+(?:team\s+roles?|multiple\s+roles?|multi[- ]user)\b/i;

function hasEstablishedSingleRoleAuth(project: ProjectState): boolean {
  const hasSingleLogin = project.items.some(
    (item) =>
      item.lifecycle === "active" &&
      item.commitment === "confirmed" &&
      item.evidence.length > 0 &&
      SINGLE_ROLE_LOGIN.test(itemText(item))
  );
  const excludesRoles = project.items.some(
    (item) =>
      item.lifecycle === "active" &&
      (item.commitment === "excluded" || EXCLUDED_TEAM_ROLES.test(itemText(item))) &&
      /\b(?:team\s+roles?|multiple\s+roles?|multi[- ]user|roles?)\b/i.test(itemText(item))
  );
  return hasSingleLogin && excludesRoles;
}

function assessBudgetInItems(project: ProjectState): BudgetAssessment {
  const activeBudgetItems = project.items.filter(
    (item) =>
      item.lifecycle === "active" &&
      item.commitment !== "excluded" &&
      item.evidence.length > 0 &&
      BUDGET_CUE.test(itemText(item))
  );

  const explicitAmounts = new Set<string>();
  let sawUnderSpecifiedExplicit = false;
  let sawApproxOrFlex = false;
  let sawHistoricalWithAmount = false;

  for (const item of activeBudgetItems) {
    const text = itemTextWithEvidence(item);
    const amounts = extractMoneyAmounts(itemText(item));
    if (amounts.length === 0) continue;

    const isHistorical = HISTORICAL_OR_NEGATED_BUDGET.test(itemText(item));
    const isApproxOrFlex = APPROX_OR_FLEX_MARKER.test(text);

    if (isHistorical) {
      sawHistoricalWithAmount = true;
      continue;
    }
    if (isApproxOrFlex) {
      sawApproxOrFlex = true;
      continue;
    }
    if (isEstablishedConfirmedItem(item)) {
      for (const amount of amounts) explicitAmounts.add(amount);
    } else if (item.commitment === "confirmed") {
      for (const amount of amounts) explicitAmounts.add(amount);
      sawUnderSpecifiedExplicit = true;
    } else {
      sawApproxOrFlex = true;
    }
  }

  if (explicitAmounts.size > 1) {
    return { status: "conflict" };
  }
  if (explicitAmounts.size === 1 && !sawApproxOrFlex && !sawHistoricalWithAmount) {
    return sawUnderSpecifiedExplicit
      ? { status: "explicit-needs-details" }
      : { status: "explicit" };
  }
  if (sawApproxOrFlex || sawHistoricalWithAmount || explicitAmounts.size > 0) {
    return { status: "approximate-or-flexible" };
  }
  return { status: "missing" };
}

/**
 * Evaluates which domain-aware decision templates are applicable and not yet
 * covered by any existing decision (open, resolved, or deactivated) or
 * established confirmed requirement.
 */
const EXPLICIT_DEFERRAL_EVIDENCE_RE =
  /\b(?:phase\s*2|later\s+phase|future\s+phase|next\s+year|after\s+launch|defer(?:red)?|postpone[ds]?|hold\s+off|not\s+now|baad\s+mein)\b/i;

/**
 * Reconciles deterministic template questions and deferred-scope impact:
 * 1. Resolves open `general.deadline` template decision ONLY when an active
 *    confirmed actionable deadline item explicitly establishes a date/duration
 *    with no active conflict flag or open pendingChange on that decision.
 *    Never auto-resolves AI-originated decisions or authorization holds.
 * 2. Downgrades open `quote-blocking` decisions to `"detail"` when ALL linked
 *    items are `tentative` AND backed by verified client evidence containing
 *    explicit deferral wording (preserving the future decision cleanly).
 */
export function reconcileDecisionLifecycle(project: ProjectState): ProjectState {
  const confirmedDeadlineItem = project.items.find((item) => {
    if (!isEstablishedConfirmedItem(item)) return false;
    const text = itemText(item);
    return (
      DEADLINE_CUE.test(text) &&
      CONCRETE_DATE_OR_DURATION.test(text) &&
      !VAGUE_DEADLINE.test(text)
    );
  });
  const hasDeadlineConflict = project.reviewFlags.some(
    (f) =>
      f.status === "open" &&
      f.kind === "conflict" &&
      Boolean(confirmedDeadlineItem && f.itemId === confirmedDeadlineItem.id)
  );
  const hasConflictingAiDeadline = project.decisions.some(
    (d) =>
      d.status === "open" &&
      d.id !== "general.deadline" &&
      d.origin !== "missing" &&
      DEADLINE_CUE.test(`${d.title} ${d.question}`)
  );

  let changed = false;
  const nextDecisions = project.decisions.map((decision) => {
    if (decision.pendingChange) {
      return decision;
    }

    // (1b) Reopen previously auto-resolved `general.deadline` ONLY if a genuine
    // conflict appears or the confirmed deadline is no longer established.
    // Manually resolved decisions are never touched.
    if (
      decision.id === "general.deadline" &&
      decision.origin === "missing" &&
      decision.status === "resolved" &&
      decision.answer?.text?.startsWith("Resolved by confirmed deadline:") &&
      (!confirmedDeadlineItem || hasDeadlineConflict || hasConflictingAiDeadline)
    ) {
      changed = true;
      return {
        ...decision,
        status: "open" as const,
        answer: null,
      };
    }

    if (decision.status !== "open") {
      return decision;
    }

    // (1) Retire answered deterministic `general.deadline` template decision.
    if (
      decision.id === "general.deadline" &&
      decision.origin === "missing" &&
      confirmedDeadlineItem &&
      !hasDeadlineConflict &&
      !hasConflictingAiDeadline
    ) {
      changed = true;
      return {
        ...decision,
        status: "resolved" as const,
        answer: {
          optionId: null,
          text: `Resolved by confirmed deadline: ${confirmedDeadlineItem.title}`,
          evidence: [...confirmedDeadlineItem.evidence],
        },
      };
    }

    // (2) Downgrade explicitly deferred `quote-blocking` decisions to `detail`,
    // and restore `quote-blocking` if a previously deferred linked item is
    // subsequently confirmed as under-specified current scope.
    if (decision.linkedItemIds.length > 0) {
      const linkedItems = decision.linkedItemIds
        .map((id) => project.items.find((it) => it.id === id))
        .filter((it): it is ProjectState["items"][number] => Boolean(it));

      if (decision.impact === "quote-blocking") {
        const allExplicitlyDeferred =
          linkedItems.length > 0 &&
          linkedItems.every(
            (it) =>
              it.commitment === "tentative" &&
              it.evidence.length > 0 &&
              it.evidence.some((ev) => EXPLICIT_DEFERRAL_EVIDENCE_RE.test(ev.quote))
          );
        if (allExplicitlyDeferred) {
          changed = true;
          return {
            ...decision,
            impact: "detail" as const,
          };
        }
      } else if (decision.impact === "detail" && linkedItems.length > 0) {
        const hadDeferralNowConfirmed = linkedItems.some(
          (it) =>
            it.lifecycle === "active" &&
            it.commitment === "confirmed" &&
            it.specStatus === "under-specified" &&
            it.evidence.some((ev) => EXPLICIT_DEFERRAL_EVIDENCE_RE.test(ev.quote))
        );
        if (hadDeferralNowConfirmed) {
          changed = true;
          return {
            ...decision,
            impact: "quote-blocking" as const,
          };
        }
      }
    }

    return decision;
  });

  return changed ? { ...project, decisions: nextDecisions } : project;
}

export function getMissingTemplates(project: ProjectState): DecisionTemplate[] {
  const context = projectContextText(project);
  const domain = inferProjectDomain(context);
  const baseTemplates = getTemplatesForDomain(domain);
  const capabilityTemplates = getComposableCapabilityTemplates(context);
  // Deduplicate composable templates by key while keeping base templates first.
  const seenKeys = new Set<string>();
  const templates: DecisionTemplate[] = [];
  for (const t of [...baseTemplates, ...capabilityTemplates]) {
    if (seenKeys.has(t.key)) continue;
    seenKeys.add(t.key);
    templates.push(t);
  }
  const explicitDeadline = hasExplicitDeadlineInItems(project);
  const explicitOrderingMethod = hasEstablishedOrderingMethodInItems(project);
  const establishedSingleRoleAuth = hasEstablishedSingleRoleAuth(project);
  const budget = assessBudgetInItems(project);

  return templates
    .filter((template) => {
      if (template.contextRequired && !template.contextRequired.test(context)) {
        return false;
      }
      if (template.excludedBy && template.excludedBy.test(context)) {
        return false;
      }
      if (decisionCoveredByExisting(template, project.decisions)) {
        return false;
      }
      // Suppress capability templates whose underlying detail is already established
      // in an active confirmed requirement (conservative exact-topic match).
      if (
        (template.key === "copy.audience" ||
          template.key === "analytics.refresh_cadence" ||
          template.key === "analytics.access_control" ||
          template.key === "analytics.history_window" ||
          template.key === "ecommerce.tax_shipping") &&
        project.items.some(
          (item) =>
            item.lifecycle === "active" &&
            item.commitment === "confirmed" &&
            item.evidence.length > 0 &&
            template.coveredBy.test(`${item.title} ${item.description}`)
        )
      ) {
        return false;
      }
      // Also suppress copy.audience when source text explicitly defines a non-TBD audience.
      if (template.key === "copy.audience") {
        const audienceMatch = project.sources
          .map((s) => s.text)
          .join("\n")
          .match(/\b(?:target\s+audience|primary\s+audience|audience)\s+(?:is|are|:)\s+([^.!?\n,;]{1,80})/i);
        if (
          audienceMatch?.[1] &&
          !/\b(?:tbd|undecided|unknown|unclear|not\s+decided|not\s+yet|still\s+deciding|to\s+be\s+decided|pending)\b/i.test(
            audienceMatch[1]
          )
        ) {
          return false;
        }
      }
      if (
        template.key === "website.ordering_method" &&
        explicitOrderingMethod
      ) {
        return false;
      }
      if (
        template.key === "website.auth_roles" &&
        establishedSingleRoleAuth
      ) {
        return false;
      }
      if (
        (template.key === "general.deadline" ||
          template.key === "video.turnaround") &&
        explicitDeadline
      ) {
        return false;
      }
      if (template.key === "general.budget" && budget.status === "explicit") {
        return false;
      }
      return true;
    })
    .map((template) => {
      if (template.key === "general.budget") {
        if (budget.status === "conflict") {
          return {
            ...template,
            title: "Resolve conflicting budget amounts",
            question:
              "Conflicting budget amounts were mentioned; confirm which budget cap applies and whether it includes taxes or third-party costs.",
          };
        }
        if (budget.status === "explicit-needs-details") {
          return {
            ...template,
            title: "Confirm budget inclusions and scope boundaries",
            question:
              "The budget amount is stated; confirm whether it includes taxes, hosting, and third-party costs.",
          };
        }
        if (budget.status === "approximate-or-flexible") {
          return {
            ...template,
            title: "Confirm approximate or flexible budget boundary",
            question:
              "An approximate, flexible, or prior budget was mentioned; confirm the current budget cap and whether it includes taxes or third-party costs.",
          };
        }
      }
      return template;
    });
}

/**
 * Creates canonical open `missing`-origin Decision records for any applicable
 * template not yet covered in `project`. Never reopens resolved decisions or
 * reactivates deactivated decisions.
 */
export function buildMissingDecisionsFromTemplates(
  project: ProjectState
): Decision[] {
  const existingIds = new Set(project.decisions.map((d) => d.id));
  const missing = getMissingTemplates(project);

  return missing
    .filter((template) => !existingIds.has(template.key))
    .map((template) => ({
      id: template.key,
      title: template.title,
      question: template.question,
      linkedItemIds: [],
      evidence: [],
      origin: "missing" as const,
      impact: template.impact,
      status: "open" as const,
      options: template.options.map((option, idx) => ({
        id: `${template.key}.opt_${idx + 1}`,
        label: option.label,
      })),
      answer: null,
    }));
}

/**
 * Detects gaps in a ProjectState deterministically and idempotently:
 * - Active items missing evidence.
 * - Open decisions prioritized via ScopeGuard.
 * - Active, non-excluded items marked `under-specified`.
 * - Applicable domain-aware decision templates not yet covered.
 *
 * Does not mutate state, reopen resolved decisions, or invent answers.
 */
export function detectGaps(project: ProjectState): DetectedGap[] {
  const gaps: DetectedGap[] = [];
  const activeItems = project.items.filter(
    (item) => item.lifecycle === "active"
  );

  for (const item of activeItems) {
    if (item.evidence.length === 0) {
      gaps.push({
        kind: "missing-evidence",
        recordId: item.id,
        message: `No verified client evidence quote for item: ${item.title}`,
      });
    }
  }

  const openDecisions = prioritizeDecisions(
    project.decisions.filter((decision) =>
      isDecisionRelevantToCurrentScope(decision, project.items)
    )
  );
  for (const decision of openDecisions) {
    gaps.push({
      kind: "unresolved-decision",
      recordId: decision.id,
      message: decision.question,
    });
  }

  for (const item of activeItems) {
    if (
      item.specStatus === "under-specified" &&
      item.commitment !== "excluded"
    ) {
      gaps.push({
        kind: "under-specified-item",
        recordId: item.id,
        message: `Item needs additional specification details: ${item.title}`,
      });
    }
  }

  for (const template of getMissingTemplates(project)) {
    gaps.push({
      kind: "unresolved-decision",
      recordId: template.key,
      message: template.question,
    });
  }

  return gaps;
}
