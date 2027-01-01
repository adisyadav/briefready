'use client';

import { useState } from 'react';
import type { Decision, Item } from '@/lib/contracts';
import {
  classifyReviewFlagKind,
  removeItem,
  updateItemManually,
  updateRecommendationStatus,
} from '@/lib/engine';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CalendarIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GridIcon,
  HelpCircleIcon,
  LinkIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PackageIcon,
  PencilIcon,
  RotateCcwIcon,
  TrashIcon,
  UsersIcon,
  WalletIcon,
} from './icons';
import { CategoryCardArtwork } from './GeometricArt';
import { DropdownMenu, MenuItem, ModalDialog } from './primitives';
import {
  addedSuggestions,
  advisoryReviewFlags,
  canManuallyReactivateItem,
  classifyDecisionType,
  classifyRequirementType,
  conditionalScopeItemIds,
  confirmedItems,
  excludedItems,
  explainAmbiguity,
  hasVerifiedSourceLink,
  highestEvidenceSequence,
  inactiveItems,
  itemColumnKind,
  missingDecisions,
  newerReplySourcesForSequence,
  openPendingChangeForItem,
  openReviewFlags,
  pendingChangeDecisions,
  persistentReviewGates,
  suggestionGuidanceForMissing,
  suggestions,
  unclearItems,
  type RequirementType,
} from './selectors';
import { ReactivateRequirementDialog } from './ReactivateRequirementDialog';
import { SourceHighlighter } from './SourceHighlighter';
import { useWorkspaceContext, type EngineCommand } from './WorkspaceContext';

type CarouselCategory = 'confirmed' | 'unclear' | 'missing';

const CAROUSEL_RING: CarouselCategory[] = ['unclear', 'confirmed', 'missing'];

const CATEGORY_META: Record<
  CarouselCategory,
  {
    label: string;
    heading: string;
    bg: string;
  }
> = {
  confirmed: {
    label: 'Confirmed',
    heading: 'Confirmed',
    bg: '#E2ECE0',
  },
  unclear: {
    label: 'Unclear',
    heading: 'Unclear',
    bg: '#FFF0D9',
  },
  missing: {
    label: 'Missing',
    heading: 'Missing',
    bg: '#FCE4DC',
  },
};

const TYPE_STYLE: Record<
  RequirementType,
  { bg: string; fg: string; Icon: typeof PackageIcon }
> = {
  Deliverable: { bg: '#E1F2FB', fg: '#1A1B1F', Icon: PackageIcon },
  Feature: { bg: '#E2ECE0', fg: '#128770', Icon: GridIcon },
  Constraint: { bg: '#FBF1DC', fg: '#9A6300', Icon: WalletIcon },
  Date: { bg: '#ECE9FD', fg: '#5B4AD6', Icon: CalendarIcon },
  Responsibility: { bg: '#F9E6E4', fg: '#A83232', Icon: UsersIcon },
};

export function RequirementAnalysisSection() {
  const {
    activeProject,
    activeMeta,
    runCommands,
    clearItemConditionalScope,
    setSection,
  } = useWorkspaceContext();

  const [selectedCategory, setSelectedCategory] =
    useState<CarouselCategory>('confirmed');
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [clearingItem, setClearingItem] = useState<Item | null>(null);
  const [reactivatingItem, setReactivatingItem] = useState<Item | null>(null);
  const [clearSourceId, setClearSourceId] = useState('');
  const [clearQuote, setClearQuote] = useState('');
  const [clearNewReply, setClearNewReply] = useState('');
  const [clearError, setClearError] = useState<string | null>(null);
  const [showAdditional, setShowAdditional] = useState(false);
  const [showDeferredDetails, setShowDeferredDetails] = useState(false);

  if (!activeProject || !activeMeta) return null;

  const confirmed = confirmedItems(activeProject);
  const unclear = unclearItems(activeProject);
  const missing = missingDecisions(activeProject);
  const excluded = excludedItems(activeProject);
  const inactive = inactiveItems(activeProject);
  const pendingRecs = suggestions(activeProject);
  const acceptedRecs = addedSuggestions(activeProject);
  const deferredChanges = pendingChangeDecisions(activeProject);
  const openFlags = openReviewFlags(activeProject);
  const persistentGates = persistentReviewGates(activeProject);
  const advisoryFlags = advisoryReviewFlags(activeProject);
  const conditionalIds = conditionalScopeItemIds(activeProject);
  const pendingConfirmed = confirmed.filter((i) => i.reviewStatus === 'pending');

  function openConditionalClearModal(item: Item) {
    const minSeq = highestEvidenceSequence(activeProject!, item.evidence);
    const newer = newerReplySourcesForSequence(activeProject!, minSeq);
    setClearingItem(item);
    setClearSourceId(newer[0]?.id ?? '');
    setClearQuote(newer[0]?.text ?? '');
    setClearNewReply('');
    setClearError(null);
  }

  const counts: Record<CarouselCategory, number> = {
    confirmed: confirmed.length,
    unclear: unclear.length,
    missing: missing.length,
  };

  // Keep selected category centered between the other two options
  const centerIdx = CAROUSEL_RING.indexOf(selectedCategory);
  const orderedSlots: CarouselCategory[] = [
    CAROUSEL_RING[(centerIdx + 2) % 3]!,
    selectedCategory,
    CAROUSEL_RING[(centerIdx + 1) % 3]!,
  ];

  function rotate(delta: -1 | 1) {
    const nextIdx = (centerIdx + delta + 3) % 3;
    setSelectedCategory(CAROUSEL_RING[nextIdx]!);
  }

  function focusCardFromHighlight(itemId: string) {
    const item = activeProject?.items.find((i) => i.id === itemId);
    if (item && activeProject) {
      const kind = itemColumnKind(activeProject, item);
      if (kind === 'confirmed' || kind === 'unclear') {
        setSelectedCategory(kind);
      }
    }
    setActiveItemId(itemId);
    requestAnimationFrame(() => {
      document
        .getElementById(`req-card-${itemId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  function focusSourceFromCard(itemId: string) {
    setActiveItemId(itemId);
    requestAnimationFrame(() => {
      document
        .getElementById('br-source-request-top')
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  function openEditModal(item: Item) {
    setEditingItem(item);
    setEditTitle(item.title);
    setEditDesc(item.description);
  }

  const activeMetaCfg = CATEGORY_META[selectedCategory];
  const activeCount = counts[selectedCategory];

  return (
    <section className="br-fade-in mx-auto max-w-5xl space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="br-section-title">Requirement analysis</h1>
          <p className="br-support mt-1">
            Inspect extracted requirements backed by exact client wording.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingConfirmed.length > 0 && (
            <button
              type="button"
              onClick={() =>
                runCommands(
                  ...pendingConfirmed.map(
                    (item): EngineCommand => (ctx) =>
                      updateItemManually({
                        ...ctx,
                        itemId: item.id,
                        patch: { reviewStatus: 'reviewed' },
                      })
                  )
                )
              }
              className="br-btn-sky"
            >
              <CheckIcon size={15} className="text-[#1A1B1F]" />
              Review {pendingConfirmed.length} quoted
            </button>
          )}
          <button
            type="button"
            onClick={() => setSection('questions')}
            className="br-btn-apricot"
          >
            Questions (
            {activeProject.decisions.filter((d) => d.status === 'open').length})
          </button>
        </div>
      </div>

      {/* Original request (always visible above carousel selector) */}
      <div id="br-source-request-top" className="space-y-3">
        {activeProject.sources.map((src, idx) => (
          <SourceHighlighter
            key={src.id}
            project={activeProject}
            source={src}
            heading={
              src.kind === 'initial'
                ? 'Original request'
                : `Client reply ${idx + 1}`
            }
            activeItemId={activeItemId}
            onSelectItem={focusCardFromHighlight}
          />
        ))}
      </div>

      {/* Persistent Enforceable Review Gates (distinct from dismissible warnings — no dismiss X) */}
      {persistentGates.length > 0 && (
        <div
          role="region"
          aria-label="Items needing resolution"
          className="br-card border-[#BA1A1A]/35 bg-[#FCE4DC]/55 px-4 py-3.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[14px] font-semibold text-[#1A1B1F]">
                {persistentGates.length === 1
                  ? '1 item needs resolution before quoting'
                  : `${persistentGates.length} items need resolution before quoting`}
              </p>
              <p className="mt-0.5 text-[12.5px] text-[#43474F]">
                These stay open until resolved through the required review or client confirmation step — ordinary review or warning dismissal does not clear them.
              </p>
            </div>
          </div>

          <ul className="mt-3 space-y-2">
            {persistentGates.map((flag) => {
              const kind = classifyReviewFlagKind(flag);
              const kindLabel =
                kind === 'authorization-hold'
                  ? 'Confirmation required'
                  : kind === 'conditional-scope'
                    ? 'Requirements with conditions'
                    : 'Conflict';
              const targetItem = flag.itemId
                ? activeProject.items.find((i) => i.id === flag.itemId)
                : undefined;

              return (
                <li
                  key={flag.id}
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#D4D5CF] bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="inline-block rounded-full bg-[#FCE4DC] px-2.5 py-0.5 text-[11px] font-semibold text-[#BA1A1A]">
                      {kindLabel}
                    </span>
                    <p className="mt-1 text-[#1A1B1F]">{flag.reason}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {kind === 'conditional-scope' && targetItem && (
                      <button
                        type="button"
                        onClick={() => openConditionalClearModal(targetItem)}
                        className="br-btn-sky min-h-[34px] px-3 text-xs"
                      >
                        Confirm with client reply
                      </button>
                    )}
                    {kind === 'authorization-hold' && (
                      <button
                        type="button"
                        onClick={() => setSection('questions')}
                        className="br-btn-apricot min-h-[34px] px-3 text-xs"
                      >
                        Verify in Questions
                      </button>
                    )}
                    {kind === 'conflict' &&
                      targetItem &&
                      canManuallyReactivateItem(activeProject, targetItem)
                        .eligible && (
                        <button
                          type="button"
                          onClick={() => setReactivatingItem(targetItem)}
                          className="br-btn-sky min-h-[34px] px-3 text-xs"
                        >
                          Restore
                        </button>
                      )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Compact Deferred PendingChange Summary (ClarifyLoop contract update) */}
      {(() => {
        const activeDeferred = deferredChanges.filter(
          (d) =>
            d.pendingChange?.status === 'pending' ||
            d.pendingChange?.status === 'invalidated'
        );
        if (activeDeferred.length === 0) return null;
        return (
          <div className="br-card border-[#E5A114]/60 bg-[#FFF0D9]/55 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[#1A1B1F]">
                  {activeDeferred.length === 1
                    ? '1 pending change needs confirmation.'
                    : `${activeDeferred.length} pending changes need confirmation.`}
                </p>
                <p className="mt-0.5 text-[12.5px] text-[#43474F]">
                  Uncertain client wording is held separate until confirmed by a clear reply.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeferredDetails((v) => !v)}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#1A1B1F] hover:bg-white/70"
                >
                  {showDeferredDetails ? (
                    <ChevronDownIcon size={13} />
                  ) : (
                    <ChevronRightIcon size={13} />
                  )}
                  Details ({activeDeferred.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSection('questions')}
                  className="br-btn-navy br-btn-pill-navy text-xs"
                >
                  <MessageSquareIcon size={14} />
                  View questions
                </button>
              </div>
            </div>

            {showDeferredDetails && (
              <ul className="mt-3 space-y-2 border-t border-[#D4D5CF] pt-3">
                {activeDeferred.map((dec) => {
                  const pc = dec.pendingChange!;
                  const target = activeProject.items.find(
                    (i) => i.id === pc.targetItemId
                  );
                  const badgeClass =
                    pc.status === 'invalidated'
                      ? 'bg-[#FCE4DC] text-[#BA1A1A]'
                      : 'bg-[#DCE7D9] text-[#1A1B1F]';
                  return (
                    <li
                      key={dec.id}
                      className="rounded-xl border border-[#D4D5CF] bg-white px-4 py-2.5 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${badgeClass}`}
                        >
                          {pc.status}
                        </span>
                        <span className="font-semibold text-[#1A1B1F]">
                          {pc.operation.kind === 'supersede'
                            ? `Proposed removal of "${target?.title ?? pc.targetItemId}"`
                            : `Proposed revision to "${target?.title ?? pc.targetItemId}" → "${pc.operation.next.title ?? 'updated wording'}"`}
                        </span>
                      </div>
                      {pc.proposalEvidence[0]?.quote && (
                        <p className="mt-1 text-xs italic text-[#43474F]">
                          Proposal quote: “{pc.proposalEvidence[0].quote}”
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })()}

      {/* Compact Horizontal Geometric Carousel Category Selector */}
      <div
        role="region"
        aria-label="Requirement category selector"
        className="flex items-center justify-center gap-2 sm:gap-3.5"
      >
        <button
          type="button"
          aria-label="Previous requirement category"
          onClick={() => rotate(-1)}
          className="br-carousel-arrow"
        >
          <ChevronLeftIcon size={18} />
        </button>

        <div
          role="tablist"
          aria-label="Requirement categories"
          className="grid flex-1 grid-cols-3 items-center gap-1.5 sm:gap-3"
        >
          {orderedSlots.map((cat) => {
            const cfg = CATEGORY_META[cat];
            const selected = cat === selectedCategory;
            const count = counts[cat];

            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={selected}
                data-selected={selected}
                onClick={() => setSelectedCategory(cat)}
                style={{ backgroundColor: cfg.bg }}
                className="br-carousel-pill"
              >
                <span className="br-cat-text">
                  <span className="br-cat-name">{cfg.label}</span>
                  <span className="br-cat-count">
                    {count} {count === 1 ? 'item' : 'items'}
                  </span>
                </span>
                <CategoryCardArtwork category={cat} />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-label="Next requirement category"
          onClick={() => rotate(1)}
          className="br-carousel-arrow"
        >
          <ChevronRightIcon size={18} />
        </button>
      </div>

      {/* Selected Category Panel — Displays ONLY the selected category */}
      <div
        role="tabpanel"
        aria-label={activeMetaCfg.heading}
        className="br-fade-in space-y-3"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="br-sub-heading">
            {activeMetaCfg.heading}
          </h2>
          <span className="br-support font-medium">
            {activeCount} {activeCount === 1 ? 'item' : 'items'}
          </span>
        </div>

        {/* CONFIRMED — Horizontal Cards with 5 Official Requirement Types */}
        {selectedCategory === 'confirmed' && (
          <div className="space-y-3">
            {confirmed.map((item) => {
              const reqType = classifyRequirementType(item);
              const badge = TYPE_STYLE[reqType];
              const TypeIcon = badge.Icon;
              const quote = item.evidence.at(-1)?.quote;
              const sourceVerified = hasVerifiedSourceLink(activeProject, item);
              const isSelected = activeItemId === item.id;
              const pendingDec = openPendingChangeForItem(
                activeProject,
                item.id
              );

              return (
                <article
                  key={item.id}
                  id={`req-card-${item.id}`}
                  onClick={() => focusSourceFromCard(item.id)}
                  className={`br-card flex cursor-pointer items-center gap-3.5 bg-white px-4 py-4 transition-[border-color,box-shadow] sm:gap-4 sm:px-5 ${
                    isSelected
                      ? 'border-[#1A1B1F] ring-2 ring-[#DCE7D9]'
                      : 'hover:border-[#BFC1B9]'
                  }`}
                >
                  {/* Pastel Requirement Type Icon */}
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                    style={{ backgroundColor: badge.bg, color: badge.fg }}
                  >
                    <TypeIcon size={20} />
                  </div>

                  {/* Content */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-medium text-[#43474F]">
                        {reqType}
                      </span>
                      {sourceVerified && (
                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#128770]">
                          <LinkIcon size={12} />
                          Linked to source
                        </span>
                      )}
                      {item.reviewStatus === 'pending' && (
                        <>
                          <span
                            data-review-status="pending"
                            className="inline-flex items-center rounded-full bg-[#BCE6FA] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F]"
                          >
                            Awaiting your review
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              runCommands((ctx) =>
                                updateItemManually({
                                  ...ctx,
                                  itemId: item.id,
                                  patch: { reviewStatus: 'reviewed' },
                                })
                              );
                            }}
                            className="cursor-pointer rounded-full border border-[#D4D5CF] bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F] transition-colors hover:border-[#1A1B1F] hover:bg-[#ECECE8]"
                          >
                            Approve
                          </button>
                        </>
                      )}
                      {item.provenance === 'builder-edited' && (
                        <span className="rounded-full bg-[#ECECE8] px-2.5 py-0.5 text-[11.5px] font-medium text-[#43474F]">
                          Edited by you
                        </span>
                      )}
                      {pendingDec && (
                        <span className="rounded-full bg-[#FFF0D9] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F]">
                          Pending revision
                        </span>
                      )}
                      {conditionalIds.has(item.id) && (
                        <>
                          <span className="rounded-full bg-[#FCE4DC] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#BA1A1A]">
                            Requirements with conditions (awaiting confirmation)
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openConditionalClearModal(item);
                            }}
                            className="cursor-pointer rounded-full bg-[#BCE6FA] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F] hover:bg-[#a9dcf4]"
                          >
                            Confirm with client reply
                          </button>
                        </>
                      )}
                    </div>

                    <h3 className="br-card-title mt-0.5">
                      {item.title}
                    </h3>

                    {quote && (
                      <p className="mt-1 text-[13px] text-[#43474F]">
                        Original phrase:{' '}
                        <span className="italic text-[#1A1B1F]">“{quote}”</span>
                      </p>
                    )}
                  </div>

                  {/* Right: Confirmation Indicator + Compact Action Menu */}
                  <div className="flex shrink-0 items-center gap-1">
                    {item.reviewStatus === 'reviewed' ? (
                      <span
                        title="Confirmed & reviewed"
                        className="inline-flex h-10 w-10 items-center justify-center text-[#128770]"
                      >
                        <CheckCircleIcon size={20} />
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Approve ${item.title}`}
                        title="Approve quoted requirement"
                        onClick={(e) => {
                          e.stopPropagation();
                          runCommands((ctx) =>
                            updateItemManually({
                              ...ctx,
                              itemId: item.id,
                              patch: { reviewStatus: 'reviewed' },
                            })
                          );
                        }}
                        className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-[#43474F]/60 hover:bg-[#E2ECE0] hover:text-[#128770]"
                      >
                        <CheckCircleIcon size={20} />
                      </button>
                    )}

                    <DropdownMenu
                      label={`Actions for ${item.title}`}
                      trigger={<MoreHorizontalIcon size={16} />}
                    >
                      {(close) => (
                        <>
                          {item.reviewStatus === 'pending' && (
                            <MenuItem
                              onClick={() => {
                                close();
                                runCommands((ctx) =>
                                  updateItemManually({
                                    ...ctx,
                                    itemId: item.id,
                                    patch: { reviewStatus: 'reviewed' },
                                  })
                                );
                              }}
                            >
                              <CheckIcon size={14} className="text-[#128770]" />
                              Mark reviewed
                            </MenuItem>
                          )}
                          <MenuItem
                            onClick={() => {
                              close();
                              openEditModal(item);
                            }}
                          >
                            <PencilIcon size={14} /> Edit requirement
                          </MenuItem>
                          <MenuItem
                            danger
                            onClick={() => {
                              close();
                              runCommands((ctx) =>
                                removeItem({ ...ctx, itemId: item.id })
                              );
                            }}
                          >
                            <TrashIcon size={14} /> Remove from scope
                          </MenuItem>
                        </>
                      )}
                    </DropdownMenu>
                  </div>
                </article>
              );
            })}

            {confirmed.length === 0 && (
              <div className="br-card bg-white p-6 text-center text-sm text-[#43474F]">
                No explicitly confirmed requirements found in this request yet.
              </div>
            )}
          </div>
        )}

        {/* UNCLEAR — Soft Amber Horizontal Cards with Ambiguity Explanation */}
        {selectedCategory === 'unclear' && (
          <div className="space-y-3">
            {unclear.map((item) => {
              const reqType = classifyRequirementType(item);
              const quote = item.evidence.at(-1)?.quote;
              const sourceVerified = hasVerifiedSourceLink(activeProject, item);
              const isSelected = activeItemId === item.id;
              const reason = explainAmbiguity(item);

              return (
                <article
                  key={item.id}
                  id={`req-card-${item.id}`}
                  onClick={() => focusSourceFromCard(item.id)}
                  className={`br-card flex cursor-pointer items-start gap-3.5 bg-white px-4 py-4 transition-[border-color,box-shadow] sm:gap-4 sm:px-5 ${
                    isSelected
                      ? 'border-[#1A1B1F] ring-2 ring-[#DCE7D9]'
                      : 'hover:border-[#D9930F]/60'
                  }`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FFF0D9] text-[#9A6300]">
                    <HelpCircleIcon size={20} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-medium text-[#9A6300]">
                        {reqType}
                      </span>
                      {sourceVerified && (
                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#9A6300]">
                          <LinkIcon size={12} />
                          Linked to source
                        </span>
                      )}
                      {item.reviewStatus === 'pending' && (
                        <span
                          data-review-status="pending"
                          title="Requires review — reviewing confirms you inspected this unclear requirement without resolving its ambiguity"
                          className="inline-flex items-center rounded-full bg-[#BCE6FA] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F]"
                        >
                          Awaiting your review
                        </span>
                      )}
                      {item.reviewStatus === 'reviewed' && (
                        <span
                          data-reviewed="true"
                          title="Reviewed as unclear — ambiguity still needs client clarification"
                          className="inline-flex items-center gap-1 rounded-full bg-[#E2ECE0] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#128770]"
                        >
                          <CheckIcon size={12} />
                          Reviewed
                        </span>
                      )}
                      {conditionalIds.has(item.id) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openConditionalClearModal(item);
                          }}
                          className="cursor-pointer rounded-full bg-[#BCE6FA] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F] hover:bg-[#a9dcf4]"
                        >
                          Confirm with client reply
                        </button>
                      )}
                    </div>
                    <h3 className="br-card-title mt-0.5">
                      {item.title}
                    </h3>
                    {quote && (
                      <p className="mt-1 text-[13px] text-[#43474F]">
                        Original phrase:{' '}
                        <span className="italic text-[#1A1B1F]">“{quote}”</span>
                      </p>
                    )}
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#43474F]">
                      {reason}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <DropdownMenu
                      label={`Actions for ${item.title}`}
                      trigger={<MoreHorizontalIcon size={16} />}
                    >
                      {(close) => (
                        <>
                          {item.evidence.length > 0 && (
                            <MenuItem
                              onClick={() => {
                                close();
                                runCommands((ctx) =>
                                  updateItemManually({
                                    ...ctx,
                                    itemId: item.id,
                                    patch: {
                                      commitment: 'confirmed',
                                      reviewStatus: 'reviewed',
                                    },
                                  })
                                );
                              }}
                            >
                              <CheckIcon size={14} className="text-[#128770]" />
                              Mark confirmed (has quote)
                            </MenuItem>
                          )}
                          {item.reviewStatus === 'pending' && (
                            <MenuItem
                              onClick={() => {
                                close();
                                runCommands((ctx) =>
                                  updateItemManually({
                                    ...ctx,
                                    itemId: item.id,
                                    patch: { reviewStatus: 'reviewed' },
                                  })
                                );
                              }}
                            >
                              Keep as unclear (reviewed)
                            </MenuItem>
                          )}
                          <MenuItem
                            onClick={() => {
                              close();
                              openEditModal(item);
                            }}
                          >
                            <PencilIcon size={14} /> Edit requirement
                          </MenuItem>
                          <MenuItem
                            danger
                            onClick={() => {
                              close();
                              runCommands((ctx) =>
                                removeItem({ ...ctx, itemId: item.id })
                              );
                            }}
                          >
                            <TrashIcon size={14} /> Remove from scope
                          </MenuItem>
                        </>
                      )}
                    </DropdownMenu>
                  </div>
                </article>
              );
            })}

            {unclear.length === 0 && (
              <div className="br-card bg-white p-6 text-center text-sm text-[#43474F]">
                No unclear wording found in this request.
              </div>
            )}
          </div>
        )}

        {/* MISSING — Soft Dusty Rose Horizontal Cards with Suggestion ONLY */}
        {selectedCategory === 'missing' && (
          <div className="space-y-3">
            {missing.map((dec: Decision) => {
              const decType = classifyDecisionType(dec);
              return (
                <article
                  key={dec.id}
                  className="br-card flex items-start gap-3.5 bg-white px-4 py-4 sm:gap-4 sm:px-5"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FCE4DC] text-[#BA1A1A]">
                    <AlertCircleIcon size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[12.5px] font-medium text-[#BA1A1A]">
                      {decType}
                    </span>
                    <h3 className="br-card-title mt-0.5">
                      {dec.title}
                    </h3>
                    <p className="mt-1 text-[13px] text-[#43474F]">
                      <span className="font-semibold text-[#1A1B1F]">
                        Suggestion:{' '}
                      </span>
                      {suggestionGuidanceForMissing(dec)}
                    </p>
                  </div>
                </article>
              );
            })}

            {missing.length === 0 && (
              <div className="br-card bg-white p-6 text-center text-sm text-[#128770]">
                No missing decisions detected.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Secondary Scope Panel: Excluded, Inactive, Suggestions & Review Flags */}
      {(excluded.length > 0 ||
        inactive.length > 0 ||
        pendingRecs.length > 0 ||
        acceptedRecs.length > 0 ||
        openFlags.length > 0) && (
        <div className="br-card bg-white p-5">
          <button
            type="button"
            onClick={() => setShowAdditional((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-[#1A1B1F]">
                Additional scope signals
              </span>
              <span className="rounded-full bg-[#ECECE8] px-2.5 py-0.5 text-xs font-medium text-[#43474F]">
                Excluded ({excluded.length})
                {inactive.length > 0 ? ` · Inactive (${inactive.length})` : ''} ·
                Suggestions ({pendingRecs.length + acceptedRecs.length}) · Flags (
                {openFlags.length})
              </span>
            </div>
            {showAdditional ? (
              <ChevronDownIcon size={16} />
            ) : (
              <ChevronRightIcon size={16} />
            )}
          </button>

          {showAdditional && (
            <div
              className={`mt-4 grid gap-4 border-t border-[#E4E5E0] pt-4 ${
                inactive.length > 0
                  ? 'md:grid-cols-2 lg:grid-cols-4'
                  : 'md:grid-cols-3'
              }`}
            >
              {/* Excluded */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#43474F]">
                  Excluded by client ({excluded.length})
                </h3>
                {excluded.length === 0 ? (
                  <p className="text-xs text-[#43474F]">None noted.</p>
                ) : (
                  excluded.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] p-3"
                    >
                      <p className="text-sm font-semibold text-[#1A1B1F]">
                        {item.title}
                      </p>
                      {item.evidence[0] && (
                        <p className="mt-1 text-xs italic text-[#43474F]">
                          “{item.evidence[0].quote}”
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Inactive (Paused) — distinct from Excluded & Superseded */}
              {inactive.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#43474F]">
                    Paused requirements ({inactive.length})
                  </h3>
                  {inactive.map((item) => {
                    const eligibility = canManuallyReactivateItem(
                      activeProject,
                      item
                    );
                    const originLabel =
                      item.deactivationOrigin === 'manual'
                        ? 'Manual pause'
                        : eligibility.eligible
                          ? 'Paused'
                          : 'Paused by another answer';

                    return (
                      <div
                        key={item.id}
                        data-inactive-item={item.id}
                        className="rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#1A1B1F]">
                              {item.title}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  item.deactivationOrigin === 'manual' ||
                                  eligibility.eligible
                                    ? 'bg-[#FFF0D9] text-[#1A1B1F]'
                                    : 'border border-[#D4D5CF] bg-white text-[#43474F]'
                                }`}
                              >
                                {originLabel}
                              </span>
                              <span className="text-[11px] text-[#43474F]">
                                {item.commitment === 'excluded'
                                  ? 'Excluded'
                                  : item.commitment === 'tentative'
                                    ? 'Unclear'
                                    : 'Confirmed'}{' '}
                                ·{' '}
                                {item.reviewStatus === 'reviewed'
                                  ? 'Reviewed'
                                  : 'Awaiting your review'}
                              </span>
                            </div>
                          </div>

                          {eligibility.eligible && (
                            <DropdownMenu
                              label={`Actions for ${item.title}`}
                              trigger={<MoreHorizontalIcon size={16} />}
                            >
                              {(close) => (
                                <MenuItem
                                  onClick={() => {
                                    close();
                                    setReactivatingItem(item);
                                  }}
                                >
                                  <RotateCcwIcon size={14} />
                                  Restore
                                </MenuItem>
                              )}
                            </DropdownMenu>
                          )}
                        </div>

                        {item.evidence[0] && (
                          <p className="mt-1.5 text-xs italic text-[#43474F]">
                            “{item.evidence[0].quote}”
                          </p>
                        )}
                        {!eligibility.eligible && (
                          <p className="mt-1.5 text-[11.5px] text-[#43474F]">
                            Controlled by another answer — update in Questions.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* AI Suggestions — kept separate from client commitments */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#43474F]">
                  Suggested ideas (not client-asked)
                </h3>
                {[...pendingRecs, ...acceptedRecs].length === 0 ? (
                  <p className="text-xs text-[#43474F]">No suggestions.</p>
                ) : (
                  [...pendingRecs, ...acceptedRecs].map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] p-3"
                    >
                      <p className="text-sm font-semibold text-[#1A1B1F]">
                        {rec.title}
                      </p>
                      <p className="mt-1 text-xs text-[#43474F]">
                        {rec.description}
                      </p>
                      <div className="mt-2.5 flex items-center gap-2">
                        {rec.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() =>
                              runCommands((ctx) =>
                                updateRecommendationStatus({
                                  ...ctx,
                                  recommendationId: rec.id,
                                  status: 'accepted',
                                })
                              )
                            }
                            className="cursor-pointer rounded-lg bg-[#DCE7D9] px-2.5 py-1 text-xs font-semibold text-[#1A1B1F]"
                          >
                            Note for proposal
                          </button>
                        ) : (
                          <span className="rounded-full bg-[#E2ECE0] px-2 py-0.5 text-[11px] font-semibold text-[#128770]">
                            Saved as your idea
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            runCommands((ctx) =>
                              updateRecommendationStatus({
                                ...ctx,
                                recommendationId: rec.id,
                                status: 'dismissed',
                              })
                            )
                          }
                          className="cursor-pointer text-xs font-medium text-[#43474F] hover:text-[#BA1A1A]"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Open Advisory Flags (persistent gates shown separately above) */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#43474F]">
                  Advisory flags ({advisoryFlags.length})
                </h3>
                {advisoryFlags.length === 0 ? (
                  <p className="text-xs text-[#43474F]">
                    {openFlags.length > 0
                      ? 'No advisory notes (items needing resolution are shown above).'
                      : 'Supporting quotes match the original client messages. Review the requirements for accuracy.'}
                  </p>
                ) : (
                  advisoryFlags.map((flag) => (
                    <div
                      key={flag.id}
                      className="flex items-start gap-2 rounded-xl border border-[#D4D5CF] bg-[#FFF0D9]/55 p-3 text-xs text-[#1A1B1F]"
                    >
                      <AlertTriangleIcon
                        size={14}
                        className="mt-0.5 shrink-0 text-[#9A6300]"
                      />
                      <span>{flag.reason}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Governed Manual Reactivation Confirmation Modal */}
      <ReactivateRequirementDialog
        item={reactivatingItem}
        onClose={() => setReactivatingItem(null)}
      />

      {/* Governed Conditional-Scope Clearance Modal (clearConditionalScope) */}
      <ModalDialog
        open={Boolean(clearingItem)}
        title={
          clearingItem
            ? `Confirm requirement with conditions: ${clearingItem.title}`
            : 'Confirm requirement with conditions'
        }
        description="Moves this requirement into agreed deliverables using a newer, clear client reply. Editing the requirement later will require re-confirming."
        onClose={() => setClearingItem(null)}
      >
        {clearingItem && (() => {
          const minSeq = highestEvidenceSequence(
            activeProject,
            clearingItem.evidence
          );
          const newerReplies = newerReplySourcesForSequence(
            activeProject,
            minSeq
          );
          return (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                setClearError(null);
                const res = clearItemConditionalScope({
                  itemId: clearingItem.id,
                  sourceId: clearNewReply.trim()
                    ? undefined
                    : clearSourceId || undefined,
                  quote: clearNewReply.trim() || clearQuote.trim(),
                  newReplyText: clearNewReply.trim() || undefined,
                });
                if (!res.ok) {
                  setClearError(res.message);
                  return;
                }
                setClearingItem(null);
              }}
            >
              {clearingItem.evidence[0]?.quote && (
                <p className="rounded-lg border border-[#D4D5CF] bg-[#F0F0EE] px-3 py-2 text-xs text-[#43474F]">
                  Original conditional phrase:{' '}
                  <span className="italic text-[#1A1B1F]">
                    “{clearingItem.evidence[0].quote}”
                  </span>
                </p>
              )}

              {newerReplies.length > 0 && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="clear-cond-source"
                    className="block text-xs font-semibold text-[#1A1B1F]"
                  >
                    Select a strictly newer client reply
                  </label>
                  <select
                    id="clear-cond-source"
                    value={clearSourceId}
                    onChange={(e) => {
                      const src = newerReplies.find(
                        (s) => s.id === e.target.value
                      );
                      setClearSourceId(e.target.value);
                      if (src) setClearQuote(src.text);
                      setClearNewReply('');
                    }}
                    className="br-input text-xs"
                  >
                    {newerReplies.map((src, idx) => (
                      <option key={src.id} value={src.id}>
                        Newer reply {idx + 1}: {src.text.slice(0, 68)}
                        {src.text.length > 68 ? '…' : ''}
                      </option>
                    ))}
                  </select>
                  <input
                    value={clearQuote}
                    onChange={(e) => {
                      setClearQuote(e.target.value);
                      setClearNewReply('');
                    }}
                    placeholder="Exact verbatim confirmation quote from the selected reply"
                    className="br-input text-xs"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="clear-cond-new"
                  className="block text-xs font-semibold text-[#1A1B1F]"
                >
                  {newerReplies.length > 0
                    ? 'Or paste a new definitive client reply'
                    : 'Paste the newer client confirmation reply'}
                </label>
                <textarea
                  id="clear-cond-new"
                  rows={3}
                  value={clearNewReply}
                  onChange={(e) => setClearNewReply(e.target.value)}
                  placeholder='e.g. "Sales crossed 2L — definitely include online ordering."'
                  className="br-input mt-1 resize-y text-xs"
                />
              </div>

              {clearError && (
                <p
                  role="alert"
                  className="rounded-lg bg-[#FCE4DC] px-3 py-2 text-xs font-medium text-[#BA1A1A]"
                >
                  {clearError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setClearingItem(null)}
                  className="br-btn-outline"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!clearNewReply.trim() && !clearSourceId}
                  className="br-btn-navy"
                >
                  Confirm requirement with conditions
                </button>
              </div>
            </form>
          );
        })()}
      </ModalDialog>

      {/* Edit Requirement Modal */}
      <ModalDialog
        open={Boolean(editingItem)}
        title="Edit requirement"
        description="Editing wording marks this item as builder-edited so it is clearly distinguished from verbatim client quotes in the compiled checklist."
        onClose={() => setEditingItem(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingItem || !editTitle.trim()) return;
            runCommands((ctx) =>
              updateItemManually({
                ...ctx,
                itemId: editingItem.id,
                patch: {
                  title: editTitle.trim(),
                  description: editDesc,
                },
              })
            );
            setEditingItem(null);
          }}
        >
          <div>
            <label
              htmlFor="edit-req-title"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Title
            </label>
            <input
              id="edit-req-title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="br-input"
            />
          </div>
          <div>
            <label
              htmlFor="edit-req-desc"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Notes / context
            </label>
            <textarea
              id="edit-req-desc"
              rows={3}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="br-input resize-y"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!editTitle.trim()}
              className="br-btn-navy"
            >
              Save changes
            </button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
