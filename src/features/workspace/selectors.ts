import type {
  ChangeProposal,
  Decision,
  Evidence,
  Item,
  PendingChange,
  ProjectState,
  Recommendation,
  ReviewFlag,
  Source,
  StateChange,
} from '@/lib/contracts';
import {
  classifyReviewFlagKind,
  compileArtifacts,
  getOpenQuoteBlockers,
  getSourceSequenceMap,
  isConditionSatisfied,
  isDecisionRelevantToCurrentScope,
  prioritizeDecisions,
} from '@/lib/engine';
import type { Category, Highlight } from '@/components/ui';
import type { ProjectFolderMeta, QuestionPriority } from './types';

export function categoryOf(state: ProjectState, item: Item): Category {
  if (item.commitment === 'excluded') return 'excluded';
  // A flag on an already-reviewed item (e.g. a waiting pendingChange) does not undo prior confirmation.
  return item.commitment === 'tentative' ||
    (item.reviewStatus === 'pending' && hasOpenFlag(state, item.id))
    ? 'unclear'
    : 'confirmed';
}

export const waitingChange = (state: ProjectState, itemId: string) =>
  state.decisions.find(
    (d) =>
      d.status === 'open' &&
      d.pendingChange?.status === 'pending' &&
      d.pendingChange.targetItemId === itemId
  );
export function highlightsFor(state: ProjectState, source: Source): Highlight[] {
  return activeItems(state).flatMap((item) =>
    item.evidence
      .filter((e) => e.sourceId === source.id)
      .map((e) => ({
        key: item.id,
        start: e.start,
        end: e.end,
        category: categoryOf(state, item),
        label: item.title,
      }))
  );
}

export type HighlightKind = 'confirmed' | 'unclear';

export interface SourceHighlightSpan {
  itemId: string;
  start: number;
  end: number;
  kind: HighlightKind;
  title: string;
}

export interface TextSegment {
  start: number;
  end: number;
  text: string;
  highlight: SourceHighlightSpan | null;
}

export function hasOpenFlag(state: ProjectState, itemId: string): boolean {
  return state.reviewFlags.some(
    (f) => f.itemId === itemId && f.status === 'open'
  );
}

export function itemColumnKind(
  _state: ProjectState,
  item: Item
): 'confirmed' | 'unclear' | 'excluded' {
  if (item.commitment === 'excluded') return 'excluded';
  if (item.commitment === 'tentative') return 'unclear';
  return 'confirmed';
}

export function activeItems(state: ProjectState): Item[] {
  return state.items.filter((i) => i.lifecycle === 'active');
}

export function inactiveItems(state: ProjectState): Item[] {
  return state.items.filter((i) => i.lifecycle === 'inactive');
}

export function supersededItems(state: ProjectState): Item[] {
  return state.items.filter((i) => i.lifecycle === 'superseded');
}

export interface ManualReactivationEligibility {
  eligible: boolean;
  reason: string;
  /** Non-blocking advisory note when a dependency rule still governs this item. */
  dependencyNote?: string;
}

/**
 * Authoritatively determines whether an item is eligible for governed manual
 * reactivation via `reactivateItemManually`, strictly following engine
 * lifecycle, `deactivationOrigin`, and DecisionGraph rules.
 */
export function canManuallyReactivateItem(
  state: ProjectState,
  item: Item
): ManualReactivationEligibility {
  if (item.lifecycle === 'superseded') {
    return {
      eligible: false,
      reason: 'Superseded or removed requirements cannot be reactivated.',
    };
  }
  if (item.lifecycle === 'active') {
    return {
      eligible: false,
      reason:
        item.commitment === 'excluded'
          ? 'Client-excluded requirements cannot be reactivated as paused scope.'
          : 'This requirement is already active.',
    };
  }

  const governingDeps = state.dependencies.filter((dep) =>
    dep.effects.some(
      (e) =>
        e.targetType === 'item' &&
        e.targetId === item.id &&
        (e.action === 'activate' || e.action === 'deactivate')
    )
  );

  if (item.deactivationOrigin === 'dependency') {
    return {
      eligible: false,
      reason:
        'Paused by a dependency rule. Update the related decision in Questions to activate this requirement.',
    };
  }

  // Legacy inactive items without deactivationOrigin: handle conservatively
  // when governed by a dependency rule.
  if (item.deactivationOrigin === undefined && governingDeps.length > 0) {
    return {
      eligible: false,
      reason:
        'Paused by a dependency rule. Update the related decision in Questions to activate this requirement.',
    };
  }

  if (governingDeps.length > 0) {
    const startsOff = governingDeps.some((dep) =>
      dep.effects.some(
        (e) =>
          e.targetType === 'item' &&
          e.targetId === item.id &&
          e.action === 'activate'
      )
    );
    const firedEffects = governingDeps
      .filter((dep) => isConditionSatisfied(dep, state.decisions))
      .flatMap((dep) => dep.effects)
      .filter((e) => e.targetType === 'item' && e.targetId === item.id);
    const isActivated = firedEffects.some((e) => e.action === 'activate');
    const isDeactivated = firedEffects.some((e) => e.action === 'deactivate');
    const willBeHeldOffByDependency =
      isDeactivated || (startsOff && !isActivated);

    if (willBeHeldOffByDependency) {
      return {
        eligible: true,
        reason: 'Eligible to clear manual pause.',
        dependencyNote:
          'Clearing the manual pause returns this requirement to its governing dependency rule, which currently keeps it paused until the linked decision is updated.',
      };
    }
  }

  return {
    eligible: true,
    reason: 'Eligible for manual reactivation.',
  };
}

export function confirmedItems(state: ProjectState): Item[] {
  return activeItems(state).filter(
    (item) => itemColumnKind(state, item) === 'confirmed'
  );
}

export function unclearItems(state: ProjectState): Item[] {
  return activeItems(state).filter(
    (item) => itemColumnKind(state, item) === 'unclear'
  );
}

export function excludedItems(state: ProjectState): Item[] {
  return activeItems(state).filter(
    (item) => itemColumnKind(state, item) === 'excluded'
  );
}

export function missingDecisions(state: ProjectState): Decision[] {
  return prioritizeDecisions(
    state.decisions.filter(
      (d) =>
        d.status === 'open' &&
        d.origin === 'missing' &&
        !d.pendingChange
    )
  );
}

export function pendingChangeDecisions(state: ProjectState): Decision[] {
  return state.decisions.filter((d) => Boolean(d.pendingChange));
}

export function openPendingChangeForItem(
  state: ProjectState,
  itemId: string
): Decision | undefined {
  return state.decisions.find(
    (d) =>
      d.pendingChange?.targetItemId === itemId &&
      d.pendingChange.status === 'pending'
  );
}

export function suggestions(state: ProjectState): Recommendation[] {
  return state.recommendations.filter((r) => r.status === 'pending');
}

export function addedSuggestions(state: ProjectState): Recommendation[] {
  return state.recommendations.filter((r) => r.status === 'accepted');
}

export function openReviewFlags(state: ProjectState): ReviewFlag[] {
  return state.reviewFlags.filter((f) => f.status === 'open');
}

export type PersistentGateKind =
  | 'authorization-hold'
  | 'conditional-scope'
  | 'conflict';

/**
 * Returns true when a review flag represents an enforceable persistent gate
 * (authorization hold, conditional scope, or conflict) rather than a dismissible
 * advisory warning.
 */
export function isPersistentReviewGate(flag: ReviewFlag): boolean {
  const kind = classifyReviewFlagKind(flag);
  return (
    kind === 'authorization-hold' ||
    kind === 'conditional-scope' ||
    kind === 'conflict'
  );
}

export function persistentReviewGates(state: ProjectState): ReviewFlag[] {
  return openReviewFlags(state).filter(isPersistentReviewGate);
}

export function advisoryReviewFlags(state: ProjectState): ReviewFlag[] {
  return openReviewFlags(state).filter(
    (f) => classifyReviewFlagKind(f) === 'advisory'
  );
}

export interface ConditionalScopeEntry {
  label: string;
  itemId: string | null;
}

function compilerLabelForItem(item: Item): string {
  const title = item.title.trim();
  const desc = item.description.trim();
  let base = title;
  if (desc.length > 0) {
    const tLow = title.toLowerCase();
    const dLow = desc.toLowerCase();
    if (dLow === tLow || tLow.includes(dLow)) {
      base = title;
    } else if (dLow.includes(tLow)) {
      base = desc;
    } else {
      base = `${title}: ${desc}`;
    }
  }
  if (item.specStatus === 'under-specified' && item.commitment !== 'excluded') {
    return `${base} (To be confirmed: implementation details)`;
  }
  return base;
}

/**
 * Extracts the exact engine-generated "Requirements with conditions (awaiting confirmation)"
 * entries from `compileArtifacts(state).value.brief`, matched back to active
 * item IDs when resolvable (zero duplicated engine heuristics).
 */
export function conditionalScopeEntries(
  state: ProjectState
): ConditionalScopeEntry[] {
  const compiled = compileArtifacts(state);
  if (!compiled.ok) return [];
  const marker = 'Requirements with conditions (awaiting confirmation)\n';
  const start = compiled.value.brief.indexOf(marker);
  if (start < 0) return [];

  const rest = compiled.value.brief.slice(start + marker.length);
  const section = rest.split('\n\n')[0] ?? '';
  const rawLabels = section
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) =>
      line
        .replace(/^- /, '')
        .replace(/ \[condition to confirm\]$/, '')
        .trim()
    )
    .filter(Boolean);

  if (rawLabels.length === 0) return [];

  const active = activeItems(state);
  const usedIds = new Set<string>();
  const seenLabels = new Set<string>();
  const entries: ConditionalScopeEntry[] = [];

  for (const label of rawLabels) {
    const matched =
      active.find(
        (item) =>
          !usedIds.has(item.id) &&
          item.commitment === 'confirmed' &&
          item.reviewStatus === 'reviewed' &&
          item.provenance === 'client-quoted' &&
          (compilerLabelForItem(item) === label || item.title.trim() === label)
      ) ??
      active.find(
        (item) =>
          !usedIds.has(item.id) &&
          (compilerLabelForItem(item) === label || item.title.trim() === label)
      );

    if (matched) {
      usedIds.add(matched.id);
      entries.push({ label, itemId: matched.id });
    } else if (!seenLabels.has(label)) {
      entries.push({ label, itemId: null });
    }
    seenLabels.add(label);
  }

  return entries;
}

/**
 * Authoritatively identifies active items currently held out of agreed scope
 * under `"Conditional scope (pending confirmation)"` using the engine compiler
 * and open `conditional-scope` review gates (zero duplicated heuristics).
 */
export function conditionalScopeItemIds(state: ProjectState): Set<string> {
  const ids = new Set<string>();
  for (const flag of openReviewFlags(state)) {
    if (flag.itemId && classifyReviewFlagKind(flag) === 'conditional-scope') {
      ids.add(flag.itemId);
    }
  }
  for (const entry of conditionalScopeEntries(state)) {
    if (entry.itemId) {
      ids.add(entry.itemId);
    }
  }
  return ids;
}

/**
 * Returns the highest canonical source sequence across an evidence array.
 */
export function highestEvidenceSequence(
  state: ProjectState,
  evidence: readonly Evidence[]
): number {
  const seqMap = getSourceSequenceMap(state.sources);
  let maxSeq = 1;
  for (const ev of evidence) {
    const seq = seqMap.get(ev.sourceId);
    if (seq !== undefined && seq > maxSeq) maxSeq = seq;
  }
  return maxSeq;
}

/**
 * Returns reply sources strictly newer than `afterSequence` in canonical
 * engine source sequence order.
 */
export function newerReplySourcesForSequence(
  state: ProjectState,
  afterSequence: number
): Source[] {
  const seqMap = getSourceSequenceMap(state.sources);
  return state.sources.filter(
    (s) => s.kind === 'reply' && (seqMap.get(s.id) ?? 0) > afterSequence
  );
}

/**
 * Produces a concise human-readable `previous -> next` diff (or withdrawal
 * target) for a pending deferred change so exact client quotes can be verified
 * right beside the proposed operation.
 */
export function describePendingOperation(
  project: ProjectState,
  pc: PendingChange
): { headline: string; before?: string; after?: string; isWithdrawal: boolean } {
  const target = project.items.find((i) => i.id === pc.targetItemId);
  const targetTitle = target?.title ?? pc.targetItemId;
  if (pc.operation.kind === 'supersede') {
    return {
      headline: `Remove "${targetTitle}" from active scope`,
      before: targetTitle,
      after: 'Removed (superseded)',
      isWithdrawal: true,
    };
  }
  const prevTitle = pc.operation.previous.title ?? targetTitle;
  const nextTitle = pc.operation.next.title ?? targetTitle;
  const prevDesc = pc.operation.previous.description;
  const nextDesc = pc.operation.next.description;
  const before =
    prevTitle !== nextTitle
      ? prevTitle
      : prevDesc !== undefined && prevDesc !== nextDesc
        ? `${targetTitle}: ${prevDesc || '(no description)'}`
        : prevTitle;
  const after =
    prevTitle !== nextTitle
      ? nextTitle
      : nextDesc !== undefined && prevDesc !== nextDesc
        ? `${targetTitle}: ${nextDesc}`
        : nextTitle;
  return {
    headline: `Revise "${targetTitle}"`,
    before,
    after,
    isWithdrawal: false,
  };
}

/**
 * Generates concise, context-specific clarification guidance for Missing cards
 * without ever emitting "Original phrase", "Not specified", or "To be confirmed".
 */
export function suggestionGuidanceForMissing(decision: Decision): string {
  const combined = `${decision.title} ${decision.question}`.toLowerCase();
  if (/content|copy|text|image|photo|asset/.test(combined)) {
    return 'Clarify who will provide text and images.';
  }
  if (/page|section|sitemap/.test(combined)) {
    return 'Ask the client which pages are needed.';
  }
  if (/completion|criteria|accept|sign[- ]?off|done|finished/.test(combined)) {
    return 'Agree on what defines a finished website.';
  }
  if (/deadline|launch|date|timeline|turnaround/.test(combined)) {
    return 'Ask for a specific target delivery date.';
  }
  if (/budget|price|cost|cap/.test(combined)) {
    return 'Confirm an approximate budget range before quoting.';
  }
  if (/domain|hosting|deployment|dns|server/.test(combined)) {
    return 'Confirm who owns the domain and hosting setup.';
  }
  if (/order|checkout|payment|whatsapp/.test(combined)) {
    return 'Clarify how customers will place and pay for orders.';
  }
  if (/login|sign[- ]?in|user\s+role|auth/.test(combined)) {
    return 'Confirm which user roles need account access.';
  }
  if (/cms|admin|update/.test(combined)) {
    return 'Clarify whether the client will edit content themselves.';
  }
  // Fall back to turning the question into direct guidance.
  return decision.question.endsWith('?')
    ? `Ask the client: ${decision.question}`
    : decision.question;
}

/**
 * Builds exact UTF-16 source highlight spans for a given source message.
 * Only Confirmed (#E2ECE0) and Unclear (#FFF0D9) items are highlighted;
 * Missing decisions are never given invented highlights.
 */
export function highlightsForSource(
  state: ProjectState,
  source: Source
): SourceHighlightSpan[] {
  const spans: SourceHighlightSpan[] = [];
  for (const item of activeItems(state)) {
    const kind = itemColumnKind(state, item);
    if (kind === 'excluded') continue;
    for (const ev of item.evidence) {
      if (ev.sourceId !== source.id) continue;
      if (
        ev.start < 0 ||
        ev.end > source.text.length ||
        ev.end <= ev.start ||
        source.text.slice(ev.start, ev.end) !== ev.quote
      ) {
        continue;
      }
      spans.push({
        itemId: item.id,
        start: ev.start,
        end: ev.end,
        kind,
        title: item.title,
      });
    }
  }
  return spans;
}

/**
 * Splits verbatim text into non-overlapping segments using exact UTF-16 offsets,
 * preserving every character, space, and punctuation mark verbatim.
 */
export function buildHighlightSegments(
  text: string,
  spans: readonly SourceHighlightSpan[]
): TextSegment[] {
  if (!text) return [];
  const boundaries = new Set<number>([0, text.length]);
  for (const span of spans) {
    boundaries.add(Math.max(0, Math.min(text.length, span.start)));
    boundaries.add(Math.max(0, Math.min(text.length, span.end)));
  }
  const sorted = [...boundaries].sort((a, b) => a - b);
  const segments: TextSegment[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i]!;
    const end = sorted[i + 1]!;
    if (end <= start) continue;
    // Pick the tightest span covering [start, end)
    const covering = spans
      .filter((s) => s.start <= start && s.end >= end)
      .sort((a, b) => a.end - a.start - (b.end - b.start));
    segments.push({
      start,
      end,
      text: text.slice(start, end),
      highlight: covering[0] ?? null,
    });
  }
  return segments;
}

export interface ProposalReviewRow {
  key: string;
  changes: StateChange[];
  label: string;
  tone: 'confirmed' | 'unclear' | 'missing' | 'neutral';
  before?: string;
  title: string;
  detail?: string;
  evidence: Evidence[];
  pendingChangeStatus?: 'pending' | 'applied' | 'rejected' | 'invalidated';
  decisionId?: string;
  /** True when approving this row upgrades an untrusted AI candidate into a builder-verified AuthorizationBinding. */
  requiresBuilderVerification?: boolean;
}

/**
 * Groups ClarifyLoop `ChangeProposal.changes` into atomic selectable rows.
 * Crucially keeps `resolve_decision` + `update_decision` (pendingChange) +
 * linked `update_item` / `supersede_item` together so partial approval never
 * splits a deferred pending-change transaction.
 */
export function groupProposalChanges(
  project: ProjectState,
  proposal: ChangeProposal
): ProposalReviewRow[] {
  const all = proposal.changes;
  const itemById = (id: string) => project.items.find((i) => i.id === id);
  const decisionById = (id: string) =>
    project.decisions.find((d) => d.id === id);
  const consumed = new Set<number>();
  const rows: ProposalReviewRow[] = [];

  // Pass 1: Group resolve_decision + companion pendingChange updates atomically
  all.forEach((change, idx) => {
    if (change.type !== 'resolve_decision' || consumed.has(idx)) return;
    const group: StateChange[] = [change];
    consumed.add(idx);

    const decision = decisionById(change.decisionId);
    const companionIdx = all.findIndex(
      (c, j) =>
        !consumed.has(j) &&
        c.type === 'update_decision' &&
        c.decisionId === change.decisionId &&
        Boolean(c.next.pendingChange)
    );

    let pcStatus: ProposalReviewRow['pendingChangeStatus'];
    let targetItemId: string | null = null;
    if (companionIdx >= 0) {
      const comp = all[companionIdx]!;
      consumed.add(companionIdx);
      group.push(comp);
      if (comp.type === 'update_decision' && comp.next.pendingChange) {
        pcStatus = comp.next.pendingChange.status;
        targetItemId = comp.next.pendingChange.targetItemId;
      }
    }

    let detail: string | undefined;
    let before: string | undefined;
    const isPendingAcceptance =
      Boolean(decision?.pendingChange?.status === 'pending') &&
      change.nextAnswer.optionId === decision?.pendingChange?.acceptOptionId &&
      pcStatus === 'applied';

    if (targetItemId && pcStatus === 'applied') {
      const targetIdx = all.findIndex(
        (c, j) =>
          !consumed.has(j) &&
          ((c.type === 'update_item' && c.itemId === targetItemId) ||
            (c.type === 'supersede_item' && c.itemId === targetItemId))
      );
      if (targetIdx >= 0) {
        const targetChange = all[targetIdx]!;
        consumed.add(targetIdx);
        group.push(targetChange);
        const existingTitle = itemById(targetItemId)?.title ?? targetItemId;
        if (targetChange.type === 'supersede_item') {
          before = existingTitle;
          detail = `Withdrawal target: remove "${existingTitle}" from active scope`;
        } else if (targetChange.type === 'update_item') {
          const nextTitle = targetChange.next.title ?? existingTitle;
          before = existingTitle;
          detail =
            nextTitle !== existingTitle
              ? `Proposed diff: "${existingTitle}" → "${nextTitle}"`
              : `Proposed update to "${existingTitle}"`;
        }
      }
    } else if (pcStatus === 'rejected') {
      detail = 'Deferred change explicitly rejected; original scope stays unchanged.';
    } else if (pcStatus === 'invalidated') {
      detail = 'Deferred change invalidated because the target requirement changed earlier.';
    }

    rows.push({
      key: `resolve-${change.decisionId}-${idx}`,
      changes: group,
      label: isPendingAcceptance
        ? 'Deferred change — builder verification required'
        : pcStatus === 'applied'
          ? 'Confirmed deferred change'
          : pcStatus === 'rejected'
            ? 'Rejected deferred change'
            : pcStatus === 'invalidated'
              ? 'Invalidated deferred change'
              : 'Answered question',
      tone:
        pcStatus === 'invalidated'
          ? 'missing'
          : isPendingAcceptance
            ? 'unclear'
            : pcStatus === 'applied'
              ? 'confirmed'
              : 'neutral',
      before,
      title: `${decision?.question ?? 'Clarification'} → ${change.nextAnswer.text}`,
      detail,
      evidence: change.nextAnswer.evidence,
      pendingChangeStatus: pcStatus,
      decisionId: change.decisionId,
      requiresBuilderVerification: isPendingAcceptance,
    });
  });

  // Pass 2: Remaining changes (add_item + paired supersede_item, update_item, add_decision, etc.)
  const addedItemIds = new Set(
    all.flatMap((c) => (c.type === 'add_item' ? [c.item.id] : []))
  );

  all.forEach((change, idx) => {
    if (consumed.has(idx)) return;
    switch (change.type) {
      case 'add_item': {
        consumed.add(idx);
        const paired: StateChange[] = [change];
        const replacedTitles: string[] = [];
        all.forEach((other, j) => {
          if (
            !consumed.has(j) &&
            other.type === 'supersede_item' &&
            other.supersededByItemId === change.item.id
          ) {
            consumed.add(j);
            paired.push(other);
            const oldTitle = itemById(other.itemId)?.title;
            if (oldTitle) replacedTitles.push(oldTitle);
          }
        });
        const label = !replacedTitles.length
          ? change.item.commitment === 'excluded'
            ? 'Excluded'
            : 'Added requirement'
          : change.item.commitment === 'excluded'
            ? 'Withdrawn'
            : 'Revised requirement';
        rows.push({
          key: `add-item-${change.item.id}`,
          changes: paired,
          label,
          tone:
            change.item.commitment === 'confirmed'
              ? 'confirmed'
              : change.item.commitment === 'tentative'
                ? 'unclear'
                : 'neutral',
          before: replacedTitles.join(', ') || undefined,
          title: change.item.title,
          evidence: change.item.evidence,
        });
        break;
      }
      case 'supersede_item': {
        if (change.supersededByItemId && addedItemIds.has(change.supersededByItemId)) {
          return;
        }
        consumed.add(idx);
        rows.push({
          key: `supersede-${change.itemId}-${idx}`,
          changes: [change],
          label: 'Removed requirement',
          tone: 'missing',
          title: itemById(change.itemId)?.title ?? change.itemId,
          evidence: [],
        });
        break;
      }
      case 'update_item': {
        consumed.add(idx);
        const old = itemById(change.itemId);
        const nextTitle = change.next.title ?? old?.title ?? change.itemId;
        const excluded = change.next.commitment === 'excluded';
        rows.push({
          key: `update-item-${change.itemId}-${idx}`,
          changes: [change],
          label: excluded ? 'Withdrawn' : 'Revised requirement',
          tone: excluded ? 'neutral' : 'confirmed',
          before: old && old.title !== nextTitle ? old.title : undefined,
          title: nextTitle,
          evidence: change.next.evidence?.slice(-1) ?? [],
        });
        break;
      }
      case 'add_decision': {
        consumed.add(idx);
        const pc = change.decision.pendingChange;
        rows.push({
          key: `add-dec-${change.decision.id}`,
          changes: [change],
          label: pc
            ? 'Uncertain change — needs confirmation'
            : 'New clarification question',
          tone: pc ? 'unclear' : 'missing',
          title: change.decision.question,
          detail: pc
            ? pc.operation.kind === 'supersede'
              ? 'Current requirement stays active until the client clearly confirms removing it.'
              : `Suggested change ("${pc.operation.next.title ?? 'updated wording'}") is on hold until the client gives a clear yes.`
            : undefined,
          evidence: pc ? pc.proposalEvidence : change.decision.evidence,
          pendingChangeStatus: pc?.status,
        });
        break;
      }
      case 'add_recommendation': {
        consumed.add(idx);
        rows.push({
          key: `add-rec-${change.recommendation.id}`,
          changes: [change],
          label: 'AI suggestion (separate from client scope)',
          tone: 'neutral',
          title: change.recommendation.title,
          detail: change.recommendation.description,
          evidence: [],
        });
        break;
      }
      default: {
        consumed.add(idx);
        rows.push({
          key: `other-${change.type}-${idx}`,
          changes: [change],
          label: 'State update',
          tone: 'neutral',
          title: change.type.replaceAll('_', ' '),
          evidence: [],
        });
      }
    }
  });

  return rows;
}

/**
 * Builds an approved subset of a ChangeProposal from selected review rows,
 * pruning any dangling linkedItemIds/reviewFlags referencing unticked new items.
 */
export function buildFilteredProposal(
  project: ProjectState,
  proposal: ChangeProposal,
  selectedRows: readonly ProposalReviewRow[]
): ChangeProposal {
  const keptSet = new Set(selectedRows.flatMap((r) => r.changes));
  const keptChanges = proposal.changes.filter((c) => keptSet.has(c));
  const validItemIds = new Set([
    ...project.items.map((i) => i.id),
    ...keptChanges.flatMap((c) => (c.type === 'add_item' ? [c.item.id] : [])),
  ]);

  return {
    ...proposal,
    changes: keptChanges.map((c) =>
      c.type === 'add_decision'
        ? {
            ...c,
            decision: {
              ...c.decision,
              linkedItemIds: c.decision.linkedItemIds.filter((id) =>
                validItemIds.has(id)
              ),
            },
          }
        : c
    ),
    reviewFlags: proposal.reviewFlags.filter(
      (f) => f.itemId === null || validItemIds.has(f.itemId)
    ),
  };
}

export interface ReadinessSummary {
  confirmedReviewedCount: number;
  confirmedPendingReviewCount: number;
  unclearCount: number;
  quoteBlockersCount: number;
  effortShapingCount: number;
  detailQuestionsCount: number;
  openReviewFlagsCount: number;
  pendingDeferredChangesCount: number;
  invalidatedChangesCount: number;
  builderEditedCount: number;
  statusLabel: 'Ready to quote' | 'Review required' | 'Not ready to quote';
  explanation: string;
}

/**
 * ScopeGuard explainable readiness summary — strictly zero arbitrary percentage scores.
 */
export function computeReadiness(project: ProjectState): ReadinessSummary {
  const confirmed = confirmedItems(project);
  const confirmedReviewedCount = confirmed.filter(
    (i) => i.reviewStatus === 'reviewed' && i.provenance === 'client-quoted'
  ).length;
  const confirmedPendingReviewCount = confirmed.filter(
    (i) => i.reviewStatus === 'pending'
  ).length;
  const builderEditedCount = activeItems(project).filter(
    (i) => i.provenance === 'builder-edited' && i.commitment !== 'excluded'
  ).length;
  const unclearCount = unclearItems(project).length;
  const quoteBlockers = getOpenQuoteBlockers(project.decisions, project.items);
  const quoteBlockersCount = quoteBlockers.length;
  const relevantOpenDecisions = project.decisions.filter((d) =>
    isDecisionRelevantToCurrentScope(d, project.items)
  );
  const effortShapingCount = relevantOpenDecisions.filter(
    (d) => d.impact === 'effort-shaping'
  ).length;
  const detailQuestionsCount = relevantOpenDecisions.filter(
    (d) => d.impact === 'detail'
  ).length;
  const openReviewFlagsCount = openReviewFlags(project).length;
  const pendingDeferredChangesCount = project.decisions.filter(
    (d) => d.pendingChange?.status === 'pending'
  ).length;
  const invalidatedChangesCount = project.decisions.filter(
    (d) => d.pendingChange?.status === 'invalidated'
  ).length;

  let statusLabel: ReadinessSummary['statusLabel'] = 'Ready to quote';
  let explanation =
    'No open critical questions remain. Review the brief before sharing.';

  if (quoteBlockersCount > 0) {
    statusLabel = 'Not ready to quote';
    const blockerText = `${quoteBlockersCount} ${
      quoteBlockersCount === 1
        ? 'critical question needs an answer'
        : 'critical questions need answers'
    } before committing to a fixed price.`;
    explanation =
      invalidatedChangesCount > 0
        ? `${blockerText} ${invalidatedChangesCount} pending ${
            invalidatedChangesCount === 1 ? 'change is' : 'changes are'
          } outdated and ${invalidatedChangesCount === 1 ? 'needs' : 'need'} review.`
        : blockerText;
  } else if (invalidatedChangesCount > 0) {
    statusLabel = 'Review required';
    explanation = `${invalidatedChangesCount} pending ${
      invalidatedChangesCount === 1
        ? 'change is outdated and needs'
        : 'changes are outdated and need'
    } review.`;
  } else if (
    confirmedPendingReviewCount > 0 ||
    openReviewFlagsCount > 0 ||
    pendingDeferredChangesCount > 0 ||
    unclearCount > 0
  ) {
    statusLabel = 'Review required';
    const parts: string[] = [];
    if (confirmedPendingReviewCount > 0) {
      parts.push(
        `${confirmedPendingReviewCount} ${
          confirmedPendingReviewCount === 1 ? 'requirement' : 'requirements'
        } awaiting your review`
      );
    }
    if (unclearCount > 0) {
      parts.push(
        `${unclearCount} unclear ${unclearCount === 1 ? 'phrase' : 'phrases'}`
      );
    }
    if (pendingDeferredChangesCount > 0) {
      parts.push(
        `${pendingDeferredChangesCount} pending ${
          pendingDeferredChangesCount === 1 ? 'change' : 'changes'
        }`
      );
    }
    if (openReviewFlagsCount > 0) {
      parts.push(
        `${openReviewFlagsCount} open review ${
          openReviewFlagsCount === 1 ? 'flag' : 'flags'
        }`
      );
    }
    explanation = `No quote blockers remain; ${parts.join(', ')} still ${
      parts.length === 1 &&
      (confirmedPendingReviewCount === 1 ||
        unclearCount === 1 ||
        pendingDeferredChangesCount === 1 ||
        openReviewFlagsCount === 1)
        ? 'needs'
        : 'need'
    } attention.`;
  }

  return {
    confirmedReviewedCount,
    confirmedPendingReviewCount,
    unclearCount,
    quoteBlockersCount,
    effortShapingCount,
    detailQuestionsCount,
    openReviewFlagsCount,
    pendingDeferredChangesCount,
    invalidatedChangesCount,
    builderEditedCount,
    statusLabel,
    explanation,
  };
}

/**
 * Generates the structured editable project brief derived from `compileArtifacts`
 * and `ProjectState`. Uses confirmed client commitments only, marks all
 * unresolved fields explicitly as "To be confirmed", and preserves exclusions
 * and builder-added/edited proposals separately.
 */
export function buildStructuredBrief(
  project: ProjectState,
  clientName: string,
  projectName: string,
  meta?: ProjectFolderMeta
): string {
  const compiled = compileArtifacts(project);
  const checklist = compiled.ok ? compiled.value.checklist : [];
  const exclusions = compiled.ok ? compiled.value.exclusions : [];
  const openQuestions = compiled.ok ? compiled.value.questions : [];

  const findResolvedAnswer = (pattern: RegExp): string | null => {
    const dec = project.decisions.find(
      (d) =>
        d.status === 'resolved' &&
        d.answer &&
        pattern.test(`${d.title} ${d.question}`)
    );
    if (!dec?.answer) return null;
    const isVerified = dec.answer.evidence.length > 0;
    return isVerified
      ? dec.answer.text
      : `${dec.answer.text} (manually added — awaiting client confirmation)`;
  };

  const itemsById = new Map(project.items.map((i) => [i.id, i]));
  const typeOf = (itemId: string) => {
    const it = itemsById.get(itemId);
    return it ? classifyRequirementType(it) : 'Feature';
  };
  const ofType = (type: string) => checklist.filter((c) => typeOf(c.itemId) === type).map((c) => c.text);
  const deliverables = checklist.filter((c) => !['Date', 'Constraint', 'Responsibility'].includes(typeOf(c.itemId)));
  const joined = (answer: string | null, items: string[]) =>
    [...new Set([...(answer ? [answer] : []), ...items])].join('; ') || 'To be confirmed';

  const primaryObjective =
    (deliverables.find((c) => typeOf(c.itemId) === 'Deliverable') ?? deliverables[0])?.text ?? 'To be confirmed';

  const pagesValue = findResolvedAnswer(/page|sitemap/i) ?? 'To be confirmed';
  const deadlineAnswer = findResolvedAnswer(/deadline|delivery date|launch|timeline/i);
  const deadlineValue = joined(deadlineAnswer, deadlineAnswer ? [] : ofType('Date'));
  const contentAnswer = findResolvedAnswer(/content|copy|text|image|photo/i);
  const contentValue = joined(contentAnswer, ofType('Responsibility'));
  const criteriaValue =
    findResolvedAnswer(/completion|criteria|sign[- ]?off|accept/i) ??
    'To be confirmed';
  const styleValue =
    findResolvedAnswer(/style|design/i) ?? 'To be confirmed';
  const budgetAnswer = findResolvedAnswer(/budget|price|cost/i);
  const budgetValue = joined(
    budgetAnswer,
    // an answered budget replaces the older budget line, other limits stay
    ofType('Constraint').filter((t) => !budgetAnswer || !/budget|inr|usd|rs\b|\$|₹/i.test(t))
  );

  const conditionalScope = conditionalScopeEntries(project);
  const conditionalScopeIds = new Set(
    conditionalScope
      .map((entry) => entry.itemId)
      .filter((id): id is string => id !== null)
  );

  const builderEdited = activeItems(project).filter(
    (i) => i.provenance === 'builder-edited' && i.commitment !== 'excluded'
  );
  const pendingReview = activeItems(project).filter(
    (i) =>
      !conditionalScopeIds.has(i.id) &&
      i.provenance === 'client-quoted' &&
      i.reviewStatus === 'pending' &&
      i.commitment !== 'excluded' &&
      !(
        i.commitment === 'tentative' &&
        i.linkedDecisionIds.length > 0 &&
        i.linkedDecisionIds.every((id) => project.decisions.find((d) => d.id === id)?.status === 'resolved')
      )
  );

  const lines: string[] = [
    'PROJECT BRIEF',
    '',
    `Client: ${clientName}`,
    `Project: ${projectName}`,
    '',
    'Objective:',
    primaryObjective,
    '',
    'Confirmed deliverables:',
    ...(deliverables.length > 0
      ? deliverables.map((c) => `• ${c.text}`)
      : ['• To be confirmed (review and approve quoted requirements first)']),
  ];

  if (conditionalScope.length > 0) {
    lines.push(
      '',
      'Requirements with conditions (awaiting confirmation):',
      ...conditionalScope.map((entry) => `• ${entry.label}`)
    );
  }

  lines.push(
    '',
    `Design preferences: ${styleValue}`,
    `Required pages: ${pagesValue}`,
    `Constraints & budget: ${budgetValue}`,
    `Dates and deadlines: ${deadlineValue}`,
    `Responsibilities & content ownership: ${contentValue}`,
    `Acceptance criteria: ${criteriaValue}`
  );

  if (builderEdited.length > 0) {
    lines.push(
      '',
      'Edited by you (not client-confirmed):',
      ...builderEdited.map((i) => `• ${i.title}`)
    );
  }

  if (pendingReview.length > 0) {
    lines.push(
      '',
      'Awaiting your review (not yet agreed):',
      ...pendingReview.map((i) => `• ${i.title}`)
    );
  }

  lines.push(
    '',
    'Excluded or deferred scope:',
    ...(exclusions.length > 0
      ? exclusions.map((e) => `• ${e.text}`)
      : ['• None specified'])
  );

  lines.push(
    '',
    'Unresolved decisions:',
    ...(openQuestions.length > 0
      ? openQuestions.map((q) => `• ${q.text} — To be confirmed`)
      : ['• None remaining'])
  );

  if (meta?.customBriefSections?.length) {
    for (const sec of meta.customBriefSections) {
      lines.push('', `${sec.heading}:`, sec.content || 'To be confirmed');
    }
  }

  return lines.join('\n');
}

export interface UnifiedChecklistRow {
  id: string;
  text: string;
  kind: 'confirmed' | 'manual';
  quote?: string;
  note?: string;
  itemId?: string;
}

export interface ResolvedSpecificationRow {
  decisionId: string;
  title: string;
  question: string;
  value: string;
  clientConfirmed: boolean;
  quote?: string;
}

/**
 * Returns resolved project specifications (answered decisions) cleanly
 * distinguished between client-confirmed (with verified evidence) and
 * manually added (awaiting client confirmation).
 */
export function resolvedSpecifications(
  project: ProjectState
): ResolvedSpecificationRow[] {
  return project.decisions
    .filter((d) => d.status === 'resolved' && d.answer !== null)
    .map((d) => ({
      decisionId: d.id,
      title: d.title,
      question: d.question,
      value: d.answer!.text,
      clientConfirmed: d.answer!.evidence.length > 0,
      quote: d.answer!.evidence.at(-1)?.quote,
    }));
}

/**
 * Builds the ordered unified checklist rows (confirmed engine deliverables +
 * manually added internal tasks), preserving user reordering without mixing
 * provenance.
 */
export function orderedChecklistRows(
  project: ProjectState,
  meta?: ProjectFolderMeta
): UnifiedChecklistRow[] {
  const compiled = compileArtifacts(project);
  const checklistEntries = compiled.ok ? compiled.value.checklist : [];
  const itemMap = new Map(project.items.map((i) => [i.id, i]));

  const confirmedRows: UnifiedChecklistRow[] = checklistEntries.map((entry) => ({
    id: entry.itemId,
    itemId: entry.itemId,
    text: entry.text,
    kind: 'confirmed',
    quote: itemMap.get(entry.itemId)?.evidence.at(-1)?.quote,
  }));

  const manualRows: UnifiedChecklistRow[] = (
    meta?.manualChecklistItems ?? []
  ).map((m) => ({
    id: m.id,
    text: m.text,
    note: m.note,
    kind: 'manual',
  }));

  const allRows = [...confirmedRows, ...manualRows];
  const order = meta?.checklistOrder;
  if (!order || order.length === 0) return allRows;

  const indexMap = new Map(order.map((id, idx) => [id, idx]));
  return [...allRows].sort((a, b) => {
    const ai = indexMap.get(a.id);
    const bi = indexMap.get(b.id);
    if (ai === undefined && bi === undefined) return 0;
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}

/**
 * Formats a clean, client-ready plain-text Deliverables Checklist matching
 * confirmed deliverables, internal tasks (clearly separated), resolved
 * project specifications, and pending clarifications.
 */
export function buildChecklistCopyText(
  project: ProjectState,
  meta?: ProjectFolderMeta
): string {
  const rows = orderedChecklistRows(project, meta);
  const completed = new Set(meta?.completedItemIds ?? []);
  const confirmed = rows.filter((r) => r.kind === 'confirmed');
  const manual = rows.filter((r) => r.kind === 'manual');
  const resolvedSpecs = resolvedSpecifications(project);
  const unresolved = prioritizeDecisions(
    project.decisions.filter((d) => d.status === 'open')
  );

  const lines: string[] = ['PROJECT CHECKLIST', ''];

  lines.push('Confirmed deliverables:');
  if (confirmed.length > 0) {
    for (const row of confirmed) {
      lines.push(`${completed.has(row.id) ? '☑' : '☐'} ${row.text}`);
    }
  } else {
    lines.push('• None confirmed yet');
  }

  if (manual.length > 0) {
    lines.push('', 'Internal tasks (manually added):');
    for (const row of manual) {
      lines.push(`${completed.has(row.id) ? '☑' : '☐'} ${row.text}`);
    }
  }

  if (resolvedSpecs.length > 0) {
    lines.push('', 'Resolved project specifications:');
    for (const spec of resolvedSpecs) {
      lines.push(
        spec.clientConfirmed
          ? `• ${spec.title}: ${spec.value}`
          : `• ${spec.title}: ${spec.value} (awaiting client confirmation)`
      );
    }
  }

  lines.push('', 'Pending clarifications:');
  if (unresolved.length > 0) {
    for (const dec of unresolved) {
      lines.push(`• ${dec.title} — To be confirmed`);
    }
  } else {
    lines.push('• None remaining');
  }

  return lines.join('\n');
}

export type RequirementType =
  | 'Deliverable'
  | 'Feature'
  | 'Constraint'
  | 'Date'
  | 'Responsibility';

/**
 * Dynamically classifies an extracted requirement into one of the five official
 * problem-statement categories using actual title, description, and verbatim
 * client evidence (never fabricating items to fill categories).
 */
export function classifyRequirementType(item: Item): RequirementType {
  const quote = item.evidence.map((e) => e.quote).join(' ');
  const combined = `${item.title} ${item.description} ${quote}`.toLowerCase();

  // 1. Responsibility — explicit client or builder ownership/provision
  if (
    /\b(?:client\s+(?:will\s+)?(?:provide|supply|send|handle|own|write|manage)|i\s+will\s+(?:provide|send|supply|handle|write)|we\s+will\s+(?:provide|send|supply|handle)|builder\s+(?:will\s+)?(?:provide|handle)|content\s+ownership|responsibilit|images\s+and\s+content|text\s+and\s+images)\b/i.test(
      combined
    )
  ) {
    return 'Responsibility';
  }

  // 2. Date — explicit deadlines, milestones, delivery dates, or timeline words
  const dateContext = `${item.title} ${quote}`.toLowerCase();
  if (
    /\b(?:deadline|delivery\s+(?:date|timeline)|launch\s+(?:date|by)|due\s+(?:date|by)|deliver\s+by|asap|by\s+\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)|\d{4}-\d{2}-\d{2}|within\s+\d+\s+(?:days?|weeks?|months?)|timeline|before\s+(?:diwali|christmas|easter|friday|monday|tuesday|wednesday|thursday|saturday|sunday|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d))\b/i.test(
      dateContext
    )
  ) {
    return 'Date';
  }

  // 3. Constraint — budgets, price caps, technical limits, restrictions
  if (
    /(?:budget|under\s*[₹$£€]|max(?:imum)?\s*(?:cost|budget|price)|price\s+cap|limit(?:ed)?\s+to|must\s+(?:not|only)|no\s+more\s+than|constraint|restriction|affordable|cheap|cost|inr\s*\d|[₹$£€]\s*\d)/i.test(
      combined
    )
  ) {
    return 'Constraint';
  }

  // 4. Deliverable — core artifact or tangible output expected by the client
  if (
    /\b(?:website|web\s*app|mobile\s*app|landing\s+page|microsite|portfolio|storefront|e-?commerce\s+site|redesign|brand\s+(?:identity|guidelines)|logo|brochure|flyer|poster|video|document|prototype|five-page|\d+-page)\b/i.test(
      item.title.toLowerCase()
    )
  ) {
    return 'Deliverable';
  }

  // 5. Feature — specific functionality or capability
  return 'Feature';
}

/**
 * Classifies a Missing decision into its relevant requirement type where applicable.
 */
export function classifyDecisionType(decision: Decision): RequirementType {
  const combined = `${decision.title} ${decision.question}`.toLowerCase();
  if (/content|copy|photo|image|asset|ownership|responsibilit|provide/.test(combined)) {
    return 'Responsibility';
  }
  if (/deadline|date|timeline|launch|when|turnaround/.test(combined)) {
    return 'Date';
  }
  if (/budget|price|cost|cap|limit|hosting|domain|constraint|criteria|completion/.test(combined)) {
    return 'Constraint';
  }
  if (/page|sitemap|deliverable|format|website|design|style|brand/.test(combined)) {
    return 'Deliverable';
  }
  return 'Feature';
}

/**
 * Returns a concise ambiguity explanation for an Unclear requirement card.
 */
export function explainAmbiguity(item: Item): string {
  if (item.description.trim()) return item.description.trim();
  const quote = (item.evidence.at(-1)?.quote ?? item.title).toLowerCase();
  if (/\bmodern\b/.test(quote)) {
    return '“modern” is subjective and can mean minimalist, editorial, bold colour, or interactive motion.';
  }
  if (/\bsimple\b/.test(quote)) {
    return '“simple” does not specify which pages, features, or interactions can be omitted.';
  }
  if (/\basap\b|\bsoon\b|\bquickly\b|\burgent\b/.test(quote)) {
    return 'No concrete target date or milestone schedule is defined yet.';
  }
  if (/\buser-?friendly\b|\bclean\b|\bnice\b|\bgood\b/.test(quote)) {
    return 'Subjective quality phrasing requires concrete examples or acceptance criteria.';
  }
  if (/\baffordable\b|\bcheap\b|\breasonable\b/.test(quote)) {
    return 'Cost expectations are subjective until a concrete budget range is confirmed.';
  }
  return 'This wording leaves room for interpretation and should be clarified before quoting.';
}

/**
 * Maps ScopeGuard impact, DecisionGraph prerequisite status, and ClarifyLoop
 * PendingChange state into dynamic Clarification Priority (High / Medium / Low),
 * respecting manual user overrides when present.
 */
export function resolveDecisionPriority(
  project: ProjectState,
  decision: Decision,
  overrides?: Record<string, QuestionPriority>
): QuestionPriority {
  const override = overrides?.[decision.id];
  if (override) return override;

  const isDependencyTrigger = project.dependencies.some(
    (dep) => dep.triggerDecisionId === decision.id
  );
  const hasActivePendingChange = decision.pendingChange?.status === 'pending';

  if (
    decision.impact === 'quote-blocking' ||
    isDependencyTrigger ||
    hasActivePendingChange
  ) {
    return 'high';
  }
  if (decision.impact === 'effort-shaping') {
    return 'medium';
  }
  return 'low';
}

export function customQuestionPriorityLevel(
  priority: 'quote-blocking' | 'effort-shaping' | 'detail'
): QuestionPriority {
  if (priority === 'quote-blocking') return 'high';
  if (priority === 'effort-shaping') return 'medium';
  return 'low';
}

export function priorityToCustomImpact(
  level: QuestionPriority
): 'quote-blocking' | 'effort-shaping' | 'detail' {
  if (level === 'high') return 'quote-blocking';
  if (level === 'medium') return 'effort-shaping';
  return 'detail';
}

/**
 * Returns a concise explanation of why a question is classified as High Priority.
 */
export function highPriorityReason(
  project: ProjectState,
  decision: Decision,
  isManualOverride = false
): string | null {
  if (decision.pendingChange?.status === 'pending') {
    return 'Awaits client confirmation before updating a confirmed requirement.';
  }
  const triggered = project.dependencies.filter(
    (dep) => dep.triggerDecisionId === decision.id
  );
  if (triggered.length > 0) {
    const affectedCount = triggered.reduce(
      (sum, dep) => sum + dep.effects.length,
      0
    );
    return `Affects ${affectedCount} dependent ${affectedCount === 1 ? 'requirement or question' : 'requirements or questions'}.`;
  }
  if (decision.impact === 'quote-blocking') {
    return 'Needed before committing to a fixed price or timeline.';
  }
  if (isManualOverride) {
    return 'Marked high priority manually.';
  }
  return null;
}

export const PRIORITY_WEIGHT: Record<QuestionPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Returns true strictly when the item carries at least one verified verbatim
 * evidence span matching `source.text.slice(start, end) === quote`.
 */
export function hasVerifiedSourceLink(
  project: ProjectState,
  item: Item
): boolean {
  if (item.evidence.length === 0) return false;
  const sourceMap = new Map(project.sources.map((s) => [s.id, s]));
  return item.evidence.some((ev) => {
    const source = sourceMap.get(ev.sourceId);
    if (!source) return false;
    return (
      ev.start >= 0 &&
      ev.end <= source.text.length &&
      ev.end > ev.start &&
      source.text.slice(ev.start, ev.end) === ev.quote
    );
  });
}

/**
 * Maps engine `StateChange` records into semantically accurate human-readable
 * revision labels. Crucially does NOT label a pure review action as a
 * requirement modification.
 */
export function formatStateChangeLabel(change: StateChange): string {
  switch (change.type) {
    case 'add_item':
      return 'Requirement added';
    case 'update_item': {
      const nextKeys = Object.keys(change.next).filter(
        (k) => change.next[k as keyof typeof change.next] !== undefined
      );
      if (nextKeys.length === 1 && nextKeys[0] === 'reviewStatus') {
        return change.next.reviewStatus === 'reviewed'
          ? 'Requirement reviewed'
          : 'Review status updated';
      }
      if (nextKeys.length === 1 && nextKeys[0] === 'clearances') {
        return 'Condition confirmed';
      }
      if (
        change.previous.lifecycle === 'inactive' &&
        change.next.lifecycle === 'active'
      ) {
        return 'Requirement restored';
      }
      if (
        change.previous.lifecycle === 'active' &&
        change.next.lifecycle === 'inactive'
      ) {
        return 'Requirement paused';
      }
      if (change.next.commitment === 'excluded') {
        return 'Requirement excluded';
      }
      return 'Requirement updated';
    }
    case 'supersede_item':
      return change.supersededByItemId
        ? 'Requirement replaced'
        : 'Requirement removed';
    case 'add_decision':
      return change.decision.pendingChange
        ? 'Pending change raised'
        : 'Question added';
    case 'update_decision': {
      const pcStatus = change.next.pendingChange?.status;
      if (pcStatus === 'applied') return 'Pending change applied';
      if (pcStatus === 'rejected') return 'Pending change rejected';
      if (pcStatus === 'invalidated') return 'Pending change outdated';
      return 'Question updated';
    }
    case 'resolve_decision':
      return 'Question answered';
    case 'reopen_decision':
      return 'Question reopened';
    case 'resolve_review_flag':
      return 'Review note resolved';
    case 'add_recommendation':
      return 'Suggestion added';
    case 'update_recommendation':
      return 'Suggestion updated';
    case 'add_dependency':
      return 'Dependency added';
    case 'update_dependency':
      return 'Dependency updated';
    case 'remove_dependency':
      return 'Dependency removed';
    default:
      return 'Project updated';
  }
}

export interface DashboardReadinessBadge {
  label: 'Brief ready' | 'Review required' | 'Not ready to quote';
  tone: 'ready' | 'review' | 'blocked';
  bg: string;
  fg: string;
}

/**
 * Derives the compact dashboard folder readiness indicator directly from the
 * authoritative `computeReadiness` ScopeGuard assessment (never hardcoded).
 */
export function dashboardReadinessStatus(
  project: ProjectState
): DashboardReadinessBadge {
  const readiness = computeReadiness(project);
  if (readiness.statusLabel === 'Not ready to quote') {
    return {
      label: 'Not ready to quote',
      tone: 'blocked',
      bg: '#FCE4DC',
      fg: '#BA1A1A',
    };
  }
  if (readiness.statusLabel === 'Review required') {
    return {
      label: 'Review required',
      tone: 'review',
      bg: '#FFF0D9',
      fg: '#7A4D00',
    };
  }
  return {
    label: 'Brief ready',
    tone: 'ready',
    bg: '#E2ECE0',
    fg: '#1A1B1F',
  };
}

/**
 * Deterministic avatar palette index derived strictly from `clientId` so
 * deleting or reordering clients never shifts another client's icon colour.
 */
export function stableClientAvatarIndex(clientId: string): number {
  if (clientId === 'client-olive') return 0;
  if (clientId === 'client-studio-north') return 1;
  if (clientId === 'client-bloom') return 2;
  let hash = 2166136261;
  for (let i = 0; i < clientId.length; i += 1) {
    hash ^= clientId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 5;
}

export interface ScopedWarningStore {
  appWarnings: string[];
  byProject: Record<string, string[]>;
}

export function createScopedWarningStore(
  initialAppWarnings: readonly string[] = []
): ScopedWarningStore {
  return {
    appWarnings: [...new Set(initialAppWarnings)],
    byProject: {},
  };
}

export function addProjectWarnings(
  store: ScopedWarningStore,
  projectId: string,
  incoming: readonly string[]
): ScopedWarningStore {
  if (!projectId || incoming.length === 0) return store;
  const existing = store.byProject[projectId] ?? [];
  const merged = [...new Set([...existing, ...incoming])];
  return {
    ...store,
    byProject: { ...store.byProject, [projectId]: merged },
  };
}

export function clearProjectWarnings(
  store: ScopedWarningStore,
  projectId: string
): ScopedWarningStore {
  if (!projectId || !(projectId in store.byProject)) return store;
  const next = { ...store.byProject };
  delete next[projectId];
  return { ...store, byProject: next };
}

export function migrateProjectWarnings(
  store: ScopedWarningStore,
  oldProjectId: string,
  newProjectId: string,
  incoming: readonly string[] = []
): ScopedWarningStore {
  const next = { ...store.byProject };
  delete next[oldProjectId];
  if (incoming.length > 0) {
    next[newProjectId] = [...new Set([...(next[newProjectId] ?? []), ...incoming])];
  }
  return { ...store, byProject: next };
}

export function addAppWarnings(
  store: ScopedWarningStore,
  incoming: readonly string[]
): ScopedWarningStore {
  if (incoming.length === 0) return store;
  return {
    ...store,
    appWarnings: [...new Set([...store.appWarnings, ...incoming])],
  };
}

export function clearAppWarnings(store: ScopedWarningStore): ScopedWarningStore {
  if (store.appWarnings.length === 0) return store;
  return { ...store, appWarnings: [] };
}

export function warningsForProject(
  store: ScopedWarningStore,
  projectId: string | null
): string[] {
  if (!projectId) return [];
  return store.byProject[projectId] ?? [];
}

export interface CompactWarningSummary {
  headline: string;
  subtext: string;
  tone: 'alert' | 'caution';
  details: string[];
  linkToQuestions: boolean;
}

/**
 * Formats raw engine/storage warnings into a compact, human-readable summary
 * without inventing quotation warnings when the underlying notices are unrelated.
 */
export function summarizeWarnings(
  warnings: readonly string[]
): CompactWarningSummary | null {
  if (warnings.length === 0) return null;
  const count = warnings.length;
  const hasQuoteOrClarification = warnings.some((w) =>
    /clarif|decision|pending|deferred|invalidated/i.test(w)
  );
  const hasStorageIssue = warnings.some((w) =>
    /corrupt|storage|quota|save|load/i.test(w)
  );

  if (hasStorageIssue && !hasQuoteOrClarification) {
    return {
      headline:
        count === 1
          ? '1 saved project notice.'
          : `${count} saved project notices.`,
      subtext: 'Some browser storage data was skipped or could not be loaded.',
      tone: 'caution',
      details: [...warnings],
      linkToQuestions: false,
    };
  }

  if (hasQuoteOrClarification) {
    return {
      headline:
        count === 1
          ? '1 scope clarification notice needs review.'
          : `${count} scope clarification notices need review.`,
      subtext: 'Inspect open questions or pending changes before finalising.',
      tone: 'alert',
      details: [...warnings],
      linkToQuestions: true,
    };
  }

  return {
    headline:
      count === 1
        ? '1 verification notice.'
        : `${count} verification notices.`,
    subtext: 'Review the details below before sharing the brief.',
    tone: 'caution',
    details: [...warnings],
    linkToQuestions: false,
  };
}

const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LEGACY_REVISION_SUMMARY_RE =
  /\b(?:applied\s+proposal|from\s+source|proposal\s+[0-9a-f-]{8,}|source\s+[0-9a-f-]{8,}|src_[a-z0-9_-]+|prop_[a-z0-9_-]+)\b/i;

/**
 * Display-only formatter for revision summaries in History.
 * - Preserves already readable summaries unchanged.
 * - For legacy technical summaries containing raw proposal UUIDs or source IDs,
 *   derives an accurate plain-English summary strictly from structured `changes`
 *   without inventing counts or modifying persisted history.
 */
export function formatRevisionSummary(
  summary: string,
  changes: readonly StateChange[]
): string {
  const isLegacyTechnical =
    UUID_RE.test(summary) || LEGACY_REVISION_SUMMARY_RE.test(summary);
  if (!isLegacyTechnical) return summary;

  if (/initial\s+project|created\s+project/i.test(summary)) {
    return 'Initial project state created from source.';
  }

  if (changes.length === 0) {
    return 'Updated project state.';
  }

  const parts: string[] = [];
  const added = changes.filter((c) => c.type === 'add_item').length;
  const updated = changes.filter((c) => c.type === 'update_item').length;
  const superseded = changes.filter((c) => c.type === 'supersede_item').length;
  const addedDecs = changes.filter((c) => c.type === 'add_decision').length;
  const resolvedDecs = changes.filter((c) => c.type === 'resolve_decision').length;
  const reopenedDecs = changes.filter((c) => c.type === 'reopen_decision').length;
  const resolvedFlags = changes.filter((c) => c.type === 'resolve_review_flag').length;

  const plural = (n: number, singular: string, pluralWord: string) =>
    `${n} ${n === 1 ? singular : pluralWord}`;

  if (added > 0) parts.push(`added ${plural(added, 'requirement', 'requirements')}`);
  if (updated > 0) parts.push(`updated ${plural(updated, 'requirement', 'requirements')}`);
  if (superseded > 0) parts.push(`removed ${plural(superseded, 'requirement', 'requirements')}`);
  if (addedDecs > 0) parts.push(`added ${plural(addedDecs, 'question', 'questions')}`);
  if (resolvedDecs > 0) parts.push(`answered ${plural(resolvedDecs, 'question', 'questions')}`);
  if (reopenedDecs > 0) parts.push(`reopened ${plural(reopenedDecs, 'question', 'questions')}`);
  if (resolvedFlags > 0) parts.push(`resolved ${plural(resolvedFlags, 'review note', 'review notes')}`);

  if (parts.length === 0) {
    return `Applied ${plural(changes.length, 'project update', 'project updates')}.`;
  }

  const joined = parts.join(', ');
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
}
