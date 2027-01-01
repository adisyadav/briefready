'use client';

import { useState } from 'react';
import type { Item } from '@/lib/contracts';
import { classifyReviewFlagKind, getOpenQuoteBlockers } from '@/lib/engine';
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  HistoryIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
} from './icons';
import { ReactivateRequirementDialog } from './ReactivateRequirementDialog';
import {
  advisoryReviewFlags,
  canManuallyReactivateItem,
  computeReadiness,
  formatRevisionSummary,
  formatStateChangeLabel,
  inactiveItems,
  persistentReviewGates,
  supersededItems,
} from './selectors';
import { useWorkspaceContext } from './WorkspaceContext';

export function ReadinessSection() {
  const { activeProject, setSection } = useWorkspaceContext();
  const [showFlagDetails, setShowFlagDetails] = useState(false);

  if (!activeProject) return null;

  const readiness = computeReadiness(activeProject);
  const blockers = getOpenQuoteBlockers(
    activeProject.decisions,
    activeProject.items
  );
  const persistentGates = persistentReviewGates(activeProject);
  const advisoryFlags = advisoryReviewFlags(activeProject);

  const badgeStyle =
    readiness.statusLabel === 'Ready to quote'
      ? 'bg-[#E2ECE0] text-[#0B5D4C]'
      : readiness.statusLabel === 'Not ready to quote'
        ? 'bg-[#FCE4DC] text-[#BA1A1A]'
        : 'bg-[#FFF0D9] text-[#7A4D00]';

  const noticeCount =
    advisoryFlags.length +
    readiness.pendingDeferredChangesCount +
    readiness.invalidatedChangesCount;

  return (
    <section className="br-fade-in mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="br-section-title">Project readiness</h1>
      </div>

      {/* Main Status Card */}
      <div className="br-card bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#DCE7D9] text-[#1A1B1F]">
              <ShieldCheckIcon size={20} />
            </div>
            <div>
              <span
                className={`inline-block rounded-full px-3 py-0.5 text-xs font-semibold ${badgeStyle}`}
              >
                {readiness.statusLabel}
              </span>
              <p className="mt-1.5 text-[14px] text-[#1A1B1F]">
                {readiness.explanation}
              </p>
            </div>
          </div>
          {blockers.length > 0 && (
            <button
              type="button"
              onClick={() => setSection('questions')}
              className="br-btn-outline text-[13px]"
            >
              Open questions
            </button>
          )}
        </div>

        {/* Metric Breakdown with approved simplified labels */}
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricTile
            label="Reviewed"
            value={readiness.confirmedReviewedCount}
            bg="#E2ECE0"
          />
          <MetricTile
            label="Critical questions"
            value={readiness.quoteBlockersCount}
            bg="#FCE4DC"
            alert={readiness.quoteBlockersCount > 0}
          />
          <MetricTile
            label="Unclear"
            value={readiness.unclearCount}
            bg="#FFF0D9"
          />
          <MetricTile
            label="Confirmed awaiting review"
            value={readiness.confirmedPendingReviewCount}
            bg="#DCE7D9"
          />
        </div>
      </div>

      {/* Decisions Blocking Quotation */}
      <div className="br-card bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="br-sub-heading">
            Questions to resolve before pricing ({blockers.length})
          </h2>
          {blockers.length > 0 && (
            <button
              type="button"
              onClick={() => setSection('questions')}
              className="inline-flex min-h-[40px] cursor-pointer items-center text-[13px] font-semibold text-[#1A1B1F] hover:underline"
            >
              Resolve in Questions
            </button>
          )}
        </div>

        {blockers.length === 0 ? (
          <p className="mt-3 text-[14px] text-[#0B5D4C]">
            No decisions currently block quotation.
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {blockers.map((d) => (
              <li
                key={d.id}
                className="flex items-start gap-2.5 rounded-xl bg-[#FCE4DC]/55 px-4 py-3 text-[14px] text-[#1A1B1F]"
              >
                <AlertTriangleIcon
                  size={16}
                  className="mt-0.5 shrink-0 text-[#BA1A1A]"
                />
                <div>
                  <p className="font-semibold text-[#BA1A1A]">{d.title}</p>
                  <p className="br-support mt-0.5">{d.question}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Enforceable Persistent Review Gates — distinct from dismissible advisories */}
      {persistentGates.length > 0 && (
        <div
          role="region"
          aria-label="Items needing resolution"
          className="br-card border-[#BA1A1A]/35 bg-[#FCE4DC]/45 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="br-sub-heading">
                Items needing resolution ({persistentGates.length})
              </h2>
              <p className="br-support mt-0.5">
                These stay open until resolved through the required review or client confirmation step.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSection('analysis')}
                className="br-btn-sky min-h-[36px] px-3 text-xs"
              >
                Review in Analysis
              </button>
              <button
                type="button"
                onClick={() => setSection('questions')}
                className="br-btn-apricot min-h-[36px] px-3 text-xs"
              >
                Verify in Questions
              </button>
            </div>
          </div>

          <ul className="mt-3 space-y-2">
            {persistentGates.map((flag) => {
              const kind = classifyReviewFlagKind(flag);
              const label =
                kind === 'authorization-hold'
                  ? 'Confirmation required'
                  : kind === 'conditional-scope'
                    ? 'Requirements with conditions'
                    : 'Conflict';
              return (
                <li
                  key={flag.id}
                  className="rounded-xl border border-[#D4D5CF] bg-white px-4 py-2.5 text-[13px] text-[#1A1B1F]"
                >
                  <span className="inline-block rounded-full bg-[#FCE4DC] px-2.5 py-0.5 text-[11px] font-semibold text-[#BA1A1A]">
                    {label}
                  </span>
                  <p className="mt-1">{flag.reason}</p>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Compact Expandable Advisory & ClarifyLoop Notices */}
      {noticeCount > 0 && (
        <div className="br-card bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangleIcon
                size={16}
                className={
                  readiness.invalidatedChangesCount > 0
                    ? 'text-[#BA1A1A]'
                    : 'text-[#7A4D00]'
                }
              />
              <div>
                <p className="br-card-title">
                  {noticeCount}{' '}
                  {noticeCount === 1
                    ? 'verification notice needs review.'
                    : 'verification notices need review.'}
                </p>
                {readiness.pendingDeferredChangesCount > 0 && (
                  <p className="br-support">
                    {readiness.pendingDeferredChangesCount} pending{' '}
                    {readiness.pendingDeferredChangesCount === 1
                      ? 'change awaits'
                      : 'changes await'}{' '}
                    client confirmation.
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              aria-expanded={showFlagDetails}
              onClick={() => setShowFlagDetails((v) => !v)}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg px-3 text-[13px] font-semibold text-[#1A1B1F] hover:bg-[#ECECE8]"
            >
              {showFlagDetails ? (
                <ChevronDownIcon size={14} />
              ) : (
                <ChevronRightIcon size={14} />
              )}
              {showFlagDetails ? 'Hide details' : 'View details'}
            </button>
          </div>

          {showFlagDetails && (
            <div className="mt-3 space-y-2 border-t border-[#E4E5E0] pt-3">
              {readiness.invalidatedChangesCount > 0 && (
                <p className="rounded-xl bg-[#FCE4DC] px-4 py-2.5 text-[13px] font-medium text-[#BA1A1A]">
                  {readiness.invalidatedChangesCount} pending{' '}
                  {readiness.invalidatedChangesCount === 1
                    ? 'change is'
                    : 'changes are'}{' '}
                  outdated after target requirements changed.
                </p>
              )}
              {activeProject.decisions
                .filter(
                  (d) =>
                    d.status === 'open' && d.pendingChange?.status === 'pending'
                )
                .map((d) => (
                  <p
                    key={`pending-${d.id}`}
                    className="rounded-xl border border-[#F3BC76]/80 bg-[#FFF0D9] px-4 py-2.5 text-[13px] text-[#1A1B1F]"
                  >
                    <span className="font-semibold">Awaiting client confirmation: </span>
                    {d.question}
                  </p>
                ))}
              {advisoryFlags.map((f) => (
                <p
                  key={f.id}
                  className="rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] px-4 py-2.5 text-[13px] text-[#43474F]"
                >
                  {f.reason}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function MetricTile({
  label,
  value,
  bg,
  alert = false,
}: {
  label: string;
  value: number;
  bg: string;
  alert?: boolean;
}) {
  return (
    <div className="rounded-xl p-4" style={{ backgroundColor: bg }}>
      <p className="text-[13px] font-medium text-[#43474F]">{label}</p>
      <p
        className={`br-mono mt-1 text-[24px] font-semibold ${
          alert ? 'text-[#BA1A1A]' : 'text-[#1A1B1F]'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export function RequirementHistorySection() {
  const { activeProject } = useWorkspaceContext();
  const [reactivatingItem, setReactivatingItem] = useState<Item | null>(null);

  if (!activeProject) return null;

  const revisions = [...activeProject.revisions].reverse();
  const superseded = supersededItems(activeProject);
  const inactive = inactiveItems(activeProject);

  return (
    <section className="br-fade-in mx-auto max-w-4xl space-y-6">
      <h1 className="br-section-title">Requirement history</h1>

      {/* Revisions Timeline */}
      <div className="br-card bg-white p-6">
        <div className="mb-4 flex items-center gap-2">
          <HistoryIcon size={18} className="text-[#1A1B1F]" />
          <h2 className="br-sub-heading">
            Revisions ({revisions.length})
          </h2>
        </div>

        {revisions.length === 0 ? (
          <p className="text-[14px] text-[#43474F]">
            No revisions recorded yet.
          </p>
        ) : (
          <ol className="space-y-3">
            {revisions.map((rev, idx) => (
              <li
                key={rev.id}
                className="rounded-xl border border-[#E4E5E0] bg-[#F0F0EE] px-4 py-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="br-card-title">
                    {formatRevisionSummary(rev.summary, rev.changes)}
                  </span>
                  <span className="br-mono text-xs text-[#43474F]">
                    Revision {revisions.length - idx} ·{' '}
                    {new Date(rev.createdAt).toLocaleString()}
                  </span>
                </div>
                {rev.changes.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {rev.changes.map((c, cIdx) => (
                      <span
                        key={`${rev.id}-${cIdx}`}
                        className="rounded-full border border-[#D4D5CF] bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#43474F]"
                      >
                        {formatStateChangeLabel(c)}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Superseded Requirements (Removed / Replaced with preserved evidence) */}
      <div className="br-card bg-white p-6">
        <h2 className="br-sub-heading">
          Removed &amp; replaced ({superseded.length})
        </h2>
        <p className="br-support mt-1">
          Original client quotes remain preserved for reference.
        </p>

        {superseded.length === 0 ? (
          <p className="mt-3 text-[14px] text-[#43474F]">
            No requirements have been removed or replaced.
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {superseded.map((item) => (
              <li
                key={item.id}
                className="rounded-xl border border-[#E4E5E0] bg-[#ECECE8] px-4 py-3"
              >
                <p className="text-[14px] font-medium text-[#43474F] line-through">
                  {item.title}
                </p>
                {item.evidence[0] && (
                  <p className="mt-1 text-xs italic text-[#43474F]">
                    Original phrase: “{item.evidence[0].quote}”
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Inactive Items (DecisionGraph / Manual provenance) */}
      {inactive.length > 0 && (
        <div className="br-card bg-white p-6">
          <h2 className="br-sub-heading">
            Paused requirements ({inactive.length})
          </h2>
          <p className="br-support mt-1">
            Manually paused requirements can be restored without altering
            their original classification, review status, or client evidence.
          </p>
          <ul className="mt-3 space-y-2.5">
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
                <li
                  key={item.id}
                  data-inactive-item={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] px-4 py-3 text-[14px]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[#1A1B1F]">{item.title}</p>
                    <p className="mt-0.5 text-xs text-[#43474F]">
                      {item.commitment === 'excluded'
                        ? 'Excluded'
                        : item.commitment === 'tentative'
                          ? 'Unclear'
                          : 'Confirmed'}{' '}
                      ·{' '}
                      {item.reviewStatus === 'reviewed'
                        ? 'Reviewed'
                        : 'Awaiting your review'}
                    </p>
                    {item.evidence[0] && (
                      <p className="mt-1 text-xs italic text-[#43474F]">
                        Original phrase: “{item.evidence[0].quote}”
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        item.deactivationOrigin === 'manual' ||
                        eligibility.eligible
                          ? 'bg-[#FFF0D9] text-[#1A1B1F]'
                          : 'border border-[#D4D5CF] bg-white text-[#43474F]'
                      }`}
                    >
                      {originLabel}
                    </span>
                    {eligibility.eligible && (
                      <button
                        type="button"
                        aria-label={`Restore ${item.title}`}
                        onClick={() => setReactivatingItem(item)}
                        className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full bg-[#BCE6FA] px-3 py-1 text-xs font-semibold text-[#1A1B1F] transition-colors hover:bg-[#a9dcf4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1A1B1F]"
                      >
                        <RotateCcwIcon size={13} />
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

      <ReactivateRequirementDialog
        item={reactivatingItem}
        onClose={() => setReactivatingItem(null)}
      />
    </section>
  );
}
