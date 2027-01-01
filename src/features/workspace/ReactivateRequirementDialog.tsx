'use client';

import { useState } from 'react';
import type { Item } from '@/lib/contracts';
import { AlertTriangleIcon, RotateCcwIcon } from './icons';
import { ModalDialog } from './primitives';
import { canManuallyReactivateItem } from './selectors';
import { useWorkspaceContext } from './WorkspaceContext';

interface ReactivateRequirementDialogProps {
  item: Item | null;
  onClose: () => void;
}

/**
 * Shared confirmation dialog for governed manual reactivation via the engine's
 * `reactivateItemManually` command. Preserves existing classification, review
 * status, and client evidence without promoting unreviewed or tentative items.
 */
export function ReactivateRequirementDialog({
  item,
  onClose,
}: ReactivateRequirementDialogProps) {
  const { activeProject, reactivateInactiveItem } = useWorkspaceContext();
  const [errorState, setErrorState] = useState<{
    itemId: string;
    message: string;
  } | null>(null);

  const eligibility =
    activeProject && item
      ? canManuallyReactivateItem(activeProject, item)
      : null;

  const activeError =
    item && errorState?.itemId === item.id ? errorState.message : null;

  const classificationLabel =
    item?.commitment === 'excluded'
      ? 'Excluded'
      : item?.commitment === 'tentative'
        ? 'Unclear'
        : 'Confirmed';

  const classificationClass =
    item?.commitment === 'tentative'
      ? 'bg-[#FFF0D9] text-[#1A1B1F]'
      : 'bg-[#E2ECE0] text-[#1A1B1F]';

  const reviewLabel =
    item?.reviewStatus === 'reviewed' ? 'Reviewed' : 'Awaiting your review';

  const reviewClass =
    item?.reviewStatus === 'reviewed'
      ? 'bg-[#E2ECE0] text-[#0B5D4C]'
      : 'bg-[#BCE6FA] text-[#1A1B1F]';

  function handleClose() {
    setErrorState(null);
    onClose();
  }

  function handleConfirm() {
    if (!item) return;
    setErrorState(null);
    const res = reactivateInactiveItem(item.id);
    if (!res.ok) {
      setErrorState({ itemId: item.id, message: res.message });
      return;
    }
    onClose();
  }

  return (
    <ModalDialog
      open={Boolean(item)}
      title="Restore requirement"
      description="Restore this paused requirement to active scope while keeping its existing classification, review status, and client evidence intact."
      onClose={handleClose}
    >
      {item && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] p-3.5">
            <p className="text-sm font-semibold text-[#1A1B1F]">{item.title}</p>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${classificationClass}`}
              >
                {classificationLabel}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${reviewClass}`}
              >
                {reviewLabel}
              </span>
              {item.deactivationOrigin === 'manual' && (
                <span className="rounded-full border border-[#D4D5CF] bg-white px-2.5 py-0.5 text-[11.5px] font-medium text-[#43474F]">
                  Manual pause
                </span>
              )}
            </div>

            {item.evidence[0]?.quote && (
              <p className="mt-2 text-xs text-[#43474F]">
                Original phrase:{' '}
                <span className="italic text-[#1A1B1F]">
                  “{item.evidence[0].quote}”
                </span>
              </p>
            )}
          </div>

          {eligibility?.dependencyNote && (
            <div className="flex items-start gap-2 rounded-xl border border-[#F3BC76]/85 bg-[#FFF0D9] px-3.5 py-2.5 text-xs text-[#1A1B1F]">
              <AlertTriangleIcon
                size={14}
                className="mt-0.5 shrink-0 text-[#9A6300]"
              />
              <span>{eligibility.dependencyNote}</span>
            </div>
          )}

          {eligibility && !eligibility.eligible && (
            <p
              role="alert"
              className="rounded-xl bg-[#FCE4DC] px-3.5 py-2.5 text-xs font-medium text-[#BA1A1A]"
            >
              {eligibility.reason}
            </p>
          )}

          {activeError && (
            <p
              role="alert"
              className="rounded-xl bg-[#FCE4DC] px-3.5 py-2.5 text-xs font-medium text-[#BA1A1A]"
            >
              {activeError}
            </p>
          )}

          <p className="text-xs text-[#43474F]">
            Reactivating never promotes tentative or unreviewed items into
            confirmed deliverables automatically.
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleClose}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!eligibility?.eligible}
              onClick={handleConfirm}
              className="br-btn-navy inline-flex items-center gap-1.5"
            >
              <RotateCcwIcon size={14} />
              Restore requirement
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}
