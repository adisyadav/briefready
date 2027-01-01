'use client';

import { useState } from 'react';
import type { Decision, Item } from '@/lib/contracts';
import {
  prioritizeDecisions,
  removeItem,
  reopenDecision,
  updateItemManually,
} from '@/lib/engine';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  TrashIcon,
} from './icons';
import {
  CopyActionButton,
  DropdownMenu,
  MenuItem,
  ModalDialog,
} from './primitives';
import {
  buildChecklistCopyText,
  confirmedItems,
  describePendingOperation,
  orderedChecklistRows,
  resolvedSpecifications,
  type UnifiedChecklistRow,
} from './selectors';
import { useWorkspaceContext } from './WorkspaceContext';

export function DeliverablesChecklistSection() {
  const {
    activeProject,
    activeMeta,
    runCommands,
    toggleChecklistItem,
    addManualChecklistItem,
    updateManualChecklistItem,
    deleteManualChecklistItem,
    reorderChecklistItems,
    resolveUnresolvedField,
    setSection,
  } = useWorkspaceContext();

  const [expandedEvidence, setExpandedEvidence] = useState<
    Record<string, boolean>
  >({});
  const [copiedBanner, setCopiedBanner] = useState(false);

  // Add manual internal item modal
  const [addOpen, setAddOpen] = useState(false);
  const [newItemText, setNewItemText] = useState('');
  const [newItemNote, setNewItemNote] = useState('');

  // Edit checklist item modal (supports both engine confirmed & manual items)
  const [editingRow, setEditingRow] = useState<UnifiedChecklistRow | null>(null);
  const [editingEngineItem, setEditingEngineItem] = useState<Item | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNote, setEditNote] = useState('');

  // Manual resolution of unresolved field modal (form -> review -> confirm)
  const [resolvingDecision, setResolvingDecision] = useState<Decision | null>(
    null
  );
  const [resolveOptionId, setResolveOptionId] = useState<string | null>(null);
  const [resolveValue, setResolveValue] = useState('');
  const [resolveEvidence, setResolveEvidence] = useState('');
  const [resolveAddTask, setResolveAddTask] = useState(false);
  const [resolveStep, setResolveStep] = useState<'form' | 'review'>('form');
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Drag-and-drop reorder tracking (armed only from the grip handle so
  // clicking checkboxes with minor pointer drift never initiates a drag)
  const [dragArmedId, setDragArmedId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  if (!activeProject || !activeMeta) return null;

  const rows = orderedChecklistRows(activeProject, activeMeta);
  const itemMap = new Map(activeProject.items.map((i) => [i.id, i]));
  const pendingConfirmedCount = confirmedItems(activeProject).filter(
    (i) => i.reviewStatus === 'pending'
  ).length;

  const completedCount = rows.filter((r) =>
    activeMeta.completedItemIds.includes(r.id)
  ).length;
  const totalCount = rows.length;
  const progressPct = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  const resolvedSpecs = resolvedSpecifications(activeProject);
  const unresolvedDecisions = prioritizeDecisions(
    activeProject.decisions.filter((d) => d.status === 'open')
  );

  const copyPayload = buildChecklistCopyText(activeProject, activeMeta);

  function moveRow(index: number, direction: -1 | 1) {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= rows.length) return;
    const ids = rows.map((r) => r.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(nextIndex, 0, moved!);
    reorderChecklistItems(ids);
  }

  function handleDrop(targetId: string) {
    if (!draggingId || draggingId === targetId) return;
    const ids = rows.map((r) => r.id);
    const from = ids.indexOf(draggingId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved!);
    reorderChecklistItems(ids);
    setDraggingId(null);
    setDragArmedId(null);
  }

  function openResolveModal(dec: Decision) {
    setResolvingDecision(dec);
    setResolveOptionId(null);
    setResolveValue('');
    setResolveEvidence('');
    setResolveAddTask(false);
    setResolveStep('form');
    setResolveError(null);
  }

  function handleConfirmResolve() {
    if (!resolvingDecision) return;
    const res = resolveUnresolvedField({
      decisionId: resolvingDecision.id,
      optionId: resolveOptionId,
      resolvedValue: resolveValue,
      clientEvidenceText: resolveEvidence,
      addAsInternalTask: resolveAddTask,
    });
    if (!res.ok) {
      setResolveError(res.message);
      setResolveStep('form');
      return;
    }
    setResolvingDecision(null);
  }

  return (
    <section className="br-fade-in mx-auto max-w-4xl space-y-6">
      {/* Header + Copy checklist CTA */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="br-section-title">Checklist</h1>
          <p className="br-support mt-1">
            Only confirmed project deliverables.
          </p>
        </div>

        <CopyActionButton
          text={copyPayload}
          label="Copy checklist"
          onCopied={() => {
            setCopiedBanner(true);
            window.setTimeout(() => setCopiedBanner(false), 2400);
          }}
        />
      </div>

      {copiedBanner && (
        <div
          role="status"
          aria-live="polite"
          className="br-fade-in flex items-center gap-2 rounded-xl border border-[#0B5D4C]/30 bg-[#E2ECE0] px-4 py-2.5 text-sm font-medium text-[#0B5D4C]"
        >
          <CheckIcon size={15} />
          <span>Checklist copied to clipboard.</span>
        </div>
      )}

      {pendingConfirmedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D4D5CF] bg-[#DCE7D9]/60 px-4 py-3 text-sm text-[#1A1B1F]">
          <span>
            {pendingConfirmedCount} quoted{' '}
            {pendingConfirmedCount === 1
              ? 'requirement is'
              : 'requirements are'}{' '}
            still pending review before entering confirmed deliverables.
          </span>
          <button
            type="button"
            onClick={() => setSection('analysis')}
            className="cursor-pointer font-semibold underline"
          >
            Review in Analysis
          </button>
        </div>
      )}

      {/* Checklist Rows */}
      <div className="space-y-3">
        {rows.map((row, idx) => {
          const item = row.itemId ? itemMap.get(row.itemId) : undefined;
          const isChecked = activeMeta.completedItemIds.includes(row.id);
          const showEvidence = Boolean(expandedEvidence[row.id]);
          const hasDetails = Boolean(row.quote || row.note);

          return (
            <div
              key={row.id}
              draggable={dragArmedId === row.id}
              onDragStart={(e) => {
                if (dragArmedId !== row.id) {
                  e.preventDefault();
                  return;
                }
                setDraggingId(row.id);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDrop(row.id)}
              onDragEnd={() => {
                setDraggingId(null);
                setDragArmedId(null);
              }}
              onPointerUp={() => {
                if (dragArmedId === row.id) setDragArmedId(null);
              }}
              className={`br-card px-4 py-4 transition-colors sm:px-5 ${
                isChecked
                  ? 'border-[#128770]/45 bg-[#E2ECE0]/45'
                  : 'bg-white hover:border-[#BFC1B9]'
              } ${draggingId === row.id ? 'opacity-60' : ''}`}
            >
              <div className="flex items-center gap-2 sm:gap-3.5">
                <span
                  title="Drag to reorder"
                  onPointerDown={() => setDragArmedId(row.id)}
                  onPointerCancel={() => setDragArmedId(null)}
                  className="hidden cursor-grab text-[#43474F]/55 hover:text-[#1A1B1F] sm:inline-flex"
                >
                  <GripVerticalIcon size={15} />
                </span>

                <button
                  type="button"
                  role="checkbox"
                  draggable={false}
                  aria-checked={isChecked}
                  aria-label={`Mark "${row.text}" as ${isChecked ? 'incomplete' : 'completed'}`}
                  onDragStart={(e) => e.preventDefault()}
                  onClick={() => toggleChecklistItem(row.id)}
                  className="-ml-2 inline-flex h-11 w-11 shrink-0 cursor-pointer select-none touch-manipulation items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1A1B1F] hover:[&_.br-check-circle]:border-[#128770]"
                >
                  <span
                    aria-hidden="true"
                    className="br-check-circle pointer-events-none"
                    data-checked={isChecked}
                  >
                    {isChecked && <CheckIcon size={13} strokeWidth={2.5} />}
                  </span>
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p
                      className={`br-card-title font-medium transition-colors ${
                        isChecked
                          ? 'text-[#0B5D4C] line-through'
                          : 'text-[#1A1B1F]'
                      }`}
                    >
                      {row.text}
                    </p>
                    {row.kind === 'manual' && (
                      <span className="rounded-full bg-[#ECECE8] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#43474F]">
                        Internal task
                      </span>
                    )}
                  </div>

                  {hasDetails && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedEvidence((prev) => ({
                          ...prev,
                          [row.id]: !prev[row.id],
                        }))
                      }
                      className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[12.5px] font-medium text-[#43474F] hover:text-[#1A1B1F]"
                    >
                      {showEvidence ? (
                        <ChevronDownIcon size={12} />
                      ) : (
                        <ChevronRightIcon size={12} />
                      )}
                      {row.quote ? 'Supporting quote' : 'Task note'}
                    </button>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Edit "${row.text}"`}
                    onClick={() => {
                      setEditingRow(row);
                      setEditingEngineItem(item ?? null);
                      setEditTitle(item ? item.title : row.text);
                      setEditNote(row.note ?? '');
                    }}
                    className="br-icon-btn"
                  >
                    <PencilIcon size={16} />
                  </button>
                  <DropdownMenu
                    label={`More actions for "${row.text}"`}
                    trigger={<MoreHorizontalIcon size={16} />}
                  >
                    {(close) => (
                      <>
                        <MenuItem
                          disabled={idx === 0}
                          onClick={() => {
                            close();
                            moveRow(idx, -1);
                          }}
                        >
                          <ArrowUpIcon size={14} /> Move up
                        </MenuItem>
                        <MenuItem
                          disabled={idx === rows.length - 1}
                          onClick={() => {
                            close();
                            moveRow(idx, 1);
                          }}
                        >
                          <ArrowDownIcon size={14} /> Move down
                        </MenuItem>
                        <MenuItem
                          danger
                          onClick={() => {
                            close();
                            if (row.kind === 'confirmed' && item) {
                              runCommands((ctx) =>
                                removeItem({ ...ctx, itemId: item.id })
                              );
                            } else {
                              deleteManualChecklistItem(row.id);
                            }
                          }}
                        >
                          <TrashIcon size={14} /> Delete item
                        </MenuItem>
                      </>
                    )}
                  </DropdownMenu>
                </div>
              </div>

              {showEvidence && row.quote && (
                <p className="mt-3 rounded-lg bg-[#F0F0EE] px-3.5 py-2 text-xs italic text-[#43474F]">
                  Client quote: “{row.quote}”
                </p>
              )}
              {showEvidence && !row.quote && row.note && (
                <p className="mt-3 rounded-lg bg-[#F0F0EE] px-3.5 py-2 text-xs text-[#43474F]">
                  {row.note}
                </p>
              )}
            </div>
          );
        })}

        {rows.length === 0 && (
          <div className="br-card bg-white p-6 text-center text-sm text-[#43474F]">
            No confirmed deliverables yet. Uncertain and missing decisions never
            enter this checklist automatically.
          </div>
        )}

        {/* Clearly visible "+ Add item" button */}
        <button
          type="button"
          onClick={() => {
            setNewItemText('');
            setNewItemNote('');
            setAddOpen(true);
          }}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-[#D4D5CF] bg-white py-3.5 text-sm font-semibold text-[#1A1B1F] transition-colors hover:border-[#1A1B1F] hover:bg-[#ECECE8]"
        >
          <PlusIcon size={16} />
          Add item
        </button>
      </div>

      {/* Minimal Progress Bar */}
      <div className="space-y-2 pt-1">
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-[#E6E2D8]"
          role="progressbar"
          aria-valuenow={completedCount}
          aria-valuemin={0}
          aria-valuemax={totalCount}
        >
          <div
            className="h-full rounded-full bg-[#128770] transition-[width] duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <p className="text-sm text-[#43474F]">
          {completedCount} of {totalCount}{' '}
          {totalCount === 1 ? 'deliverable' : 'deliverables'} completed
        </p>
      </div>

      {/* Resolved Project Specifications (auto-synced from ClarifyLoop + manual resolution) */}
      {resolvedSpecs.length > 0 && (
        <div className="border-t border-[#D4D5CF] pt-6">
          <h2 className="br-sub-heading">
            Resolved project specifications
          </h2>
          <p className="br-support mt-1">
            Clarified specifications automatically update the Project brief.
          </p>
          <ul className="mt-4 space-y-2.5">
            {resolvedSpecs.map((spec) => (
              <li
                key={spec.decisionId}
                className="rounded-xl border border-[#D4D5CF] bg-white px-4 py-3.5 sm:px-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="br-card-title">
                        {spec.title}
                      </span>
                      <span className="text-sm text-[#43474F]">—</span>
                      <span className="text-[15px] font-semibold text-[#1A1B1F]">
                        {spec.value}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      {spec.clientConfirmed ? (
                        <span className="rounded-full bg-[#E2ECE0] px-2.5 py-0.5 font-semibold text-[#0B5D4C]">
                          Client-confirmed
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#FFF0D9] px-2.5 py-0.5 font-semibold text-[#9A7236]">
                          Manually added — awaiting client confirmation
                        </span>
                      )}
                      {spec.quote && (
                        <span className="italic text-[#43474F]">
                          “{spec.quote}”
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      runCommands((ctx) =>
                        reopenDecision({ ...ctx, decisionId: spec.decisionId })
                      )
                    }
                    className="br-btn-outline px-3 text-xs"
                  >
                    <RotateCcwIcon size={12} />
                    Reopen
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Unresolved fields — dynamically linked with "Mark as resolved" */}
      <div className="border-t border-[#D4D5CF] pt-6">
        <h2 className="br-sub-heading">
          Unresolved fields
        </h2>

        {unresolvedDecisions.length === 0 ? (
          <p className="mt-3 text-sm text-[#0B5D4C]">
            All tracked project fields have been resolved.
          </p>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {unresolvedDecisions.map((dec) => (
              <li
                key={dec.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E5E0] bg-white px-4 py-3.5 sm:px-5"
              >
                <div className="min-w-0">
                  <p className="br-card-title font-medium">
                    {dec.title}
                  </p>
                  <p className="br-support">{dec.question}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="text-[13px] font-medium text-[#845F2A]">
                    To be confirmed
                  </span>
                  <button
                    type="button"
                    onClick={() => openResolveModal(dec)}
                    className="br-btn-outline px-3 text-xs font-semibold text-[#1A1B1F]"
                  >
                    Mark as resolved
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Add Manual Internal Checklist Item Modal */}
      <ModalDialog
        open={addOpen}
        title="Add checklist item"
        description="Manually added items are labelled as internal tasks so they remain distinct from client-confirmed deliverables."
        onClose={() => setAddOpen(false)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newItemText.trim()) return;
            addManualChecklistItem(newItemText, newItemNote);
            setAddOpen(false);
          }}
        >
          <div>
            <label
              htmlFor="add-checklist-title"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Task title
            </label>
            <input
              id="add-checklist-title"
              value={newItemText}
              onChange={(e) => setNewItemText(e.target.value)}
              placeholder="e.g. Configure staging preview link"
              className="br-input"
            />
          </div>
          <div>
            <label
              htmlFor="add-checklist-note"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Supporting note (optional)
            </label>
            <textarea
              id="add-checklist-note"
              rows={2}
              value={newItemNote}
              onChange={(e) => setNewItemNote(e.target.value)}
              placeholder="Internal context or reference"
              className="br-input resize-y"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newItemText.trim()}
              className="br-btn-navy"
            >
              Add item
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Edit Checklist Item Modal */}
      <ModalDialog
        open={Boolean(editingRow)}
        title={
          editingRow?.kind === 'confirmed'
            ? 'Edit deliverable wording'
            : 'Edit internal task'
        }
        description={
          editingRow?.kind === 'confirmed'
            ? "Edited wording is marked as your own edit, separate from the client's exact words."
            : undefined
        }
        onClose={() => setEditingRow(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingRow || !editTitle.trim()) return;
            if (editingRow.kind === 'confirmed' && editingEngineItem) {
              runCommands((ctx) =>
                updateItemManually({
                  ...ctx,
                  itemId: editingEngineItem.id,
                  patch: { title: editTitle.trim() },
                })
              );
            } else {
              updateManualChecklistItem(editingRow.id, editTitle, editNote);
            }
            setEditingRow(null);
          }}
        >
          <div>
            <label
              htmlFor="edit-checklist-title"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Title
            </label>
            <input
              id="edit-checklist-title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="br-input"
            />
          </div>
          {editingRow?.kind === 'manual' && (
            <div>
              <label
                htmlFor="edit-checklist-note"
                className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
              >
                Note (optional)
              </label>
              <textarea
                id="edit-checklist-note"
                rows={2}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="br-input resize-y"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingRow(null)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!editTitle.trim()}
              className="br-btn-navy"
            >
              Save
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Mark as Resolved Modal (with Evidence + Proposed Change Review) */}
      <ModalDialog
        open={Boolean(resolvingDecision)}
        title={
          resolvingDecision
            ? `Resolve: ${resolvingDecision.title}`
            : 'Resolve field'
        }
        description={
          resolveStep === 'form'
            ? resolvingDecision?.question
            : 'Review this proposed update before applying it to the project.'
        }
        onClose={() => setResolvingDecision(null)}
      >
        {resolvingDecision && resolveStep === 'form' && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!resolveValue.trim()) {
                setResolveError('Please enter the resolved value.');
                return;
              }
              setResolveError(null);
              setResolveStep('review');
            }}
          >
            {resolvingDecision.pendingChange?.status === 'pending' && (() => {
              const diff = describePendingOperation(
                activeProject,
                resolvingDecision.pendingChange!
              );
              return (
                <div className="rounded-xl border border-[#D4D5CF] bg-[#FFF0D9]/55 p-3 text-xs text-[#1A1B1F]">
                  <p className="font-semibold">
                    Pending change — client reply quote required to accept
                  </p>
                  <p className="mt-0.5 text-[#43474F]">
                    {diff.before && diff.after ? (
                      <>
                        <span className="line-through">{diff.before}</span> →{' '}
                        <span className="font-semibold text-[#1A1B1F]">
                          {diff.after}
                        </span>
                      </>
                    ) : (
                      diff.headline
                    )}
                  </p>
                </div>
              );
            })()}

            {resolvingDecision.options.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-semibold text-[#43474F]">
                  Quick options
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {resolvingDecision.options
                    .filter(
                      (opt) =>
                        opt.id !==
                          resolvingDecision.pendingChange?.acceptOptionId ||
                        resolveEvidence.trim().length > 0
                    )
                    .map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setResolveOptionId(opt.id);
                          setResolveValue(opt.label);
                        }}
                        className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                          resolveOptionId === opt.id
                            ? 'border-[#1A1B1F] bg-[#DCE7D9] text-[#1A1B1F]'
                            : 'border-[#D4D5CF] bg-white text-[#1A1B1F] hover:bg-[#ECECE8]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="resolve-field-value"
                className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
              >
                Resolved value or specification
              </label>
              <input
                id="resolve-field-value"
                value={resolveValue}
                onChange={(e) => {
                  setResolveValue(e.target.value);
                  setResolveOptionId(null);
                }}
                placeholder="e.g. 15 January"
                className="br-input"
              />
            </div>

            <div>
              <label
                htmlFor="resolve-field-evidence"
                className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
              >
                Supporting client clarification / quote (recommended)
              </label>
              <textarea
                id="resolve-field-evidence"
                rows={3}
                value={resolveEvidence}
                onChange={(e) => setResolveEvidence(e.target.value)}
                placeholder="Paste the client's exact message confirming this (e.g. “We need it live by 15 January.”). Leave blank to save as your own note until they confirm."
                className="br-input resize-y text-sm"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#43474F]">
              <input
                type="checkbox"
                checked={resolveAddTask}
                onChange={(e) => setResolveAddTask(e.target.checked)}
                className="h-4 w-4 accent-[#1A1B1F]"
              />
              <span>
                Also add as an internal checklist task (leave unticked for
                specifications like dates or ownership)
              </span>
            </label>

            {resolveError && (
              <p
                role="alert"
                className="rounded-lg bg-[#FCE4DC] px-3 py-2 text-xs font-medium text-[#BA1A1A]"
              >
                {resolveError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResolvingDecision(null)}
                className="br-btn-outline"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!resolveValue.trim()}
                className="br-btn-navy"
              >
                Review change
              </button>
            </div>
          </form>
        )}

        {resolvingDecision && resolveStep === 'review' && (
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border border-[#D4D5CF] bg-[#F0F0EE] p-4 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#43474F]">
                Proposed update
              </p>
              <p className="text-xs text-[#43474F] line-through">
                {resolvingDecision.title} — To be confirmed
              </p>
              <p className="font-bold text-[#1A1B1F]">
                {resolvingDecision.title} — {resolveValue.trim()}
              </p>

              {resolveEvidence.trim() ? (
                <div className="space-y-1 pt-1">
                  <span className="inline-block rounded-full bg-[#E2ECE0] px-2.5 py-0.5 text-[11px] font-semibold text-[#0B5D4C]">
                    Client-confirmed with verified quote
                  </span>
                  <p className="rounded-lg bg-white px-3 py-1.5 text-xs italic text-[#43474F]">
                    “{resolveEvidence.trim()}”
                  </p>
                </div>
              ) : (
                <div className="pt-1">
                  <span className="inline-block rounded-full bg-[#FFF0D9] px-2.5 py-0.5 text-[11px] font-semibold text-[#9A7236]">
                    Manually added — awaiting client confirmation
                  </span>
                  <p className="mt-1 text-xs text-[#43474F]">
                    No client quote attached. This will be clearly marked as
                    awaiting client confirmation in specifications and the
                    project brief.
                  </p>
                </div>
              )}

              {resolveAddTask && (
                <p className="text-xs font-medium text-[#1A1B1F]">
                  + Will also add “{resolveValue.trim()}” as a labelled internal
                  checklist task.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResolveStep('form')}
                className="br-btn-outline"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirmResolve}
                className="br-btn-navy"
              >
                Confirm update
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </section>
  );
}
