'use client';

import { useState } from 'react';
import {
  DownloadIcon,
  PlusIcon,
  RotateCcwIcon,
  TrashIcon,
} from './icons';
import { downloadTextFile } from './persistence';
import { CopyActionButton, ModalDialog } from './primitives';
import { buildStructuredBrief, conditionalScopeEntries } from './selectors';
import { useWorkspaceContext } from './WorkspaceContext';

export function EditableBriefSection() {
  const {
    activeProject,
    activeMeta,
    activeClient,
    setBriefDraft,
    resetBriefDraft,
    addBriefSection,
    deleteBriefSection,
    exportActiveProject,
    setSection,
  } = useWorkspaceContext();

  const [addSectionOpen, setAddSectionOpen] = useState(false);
  const [sectionHeading, setSectionHeading] = useState('');
  const [sectionContent, setSectionContent] = useState('');

  if (!activeProject || !activeMeta) return null;

  const conditionalScope = conditionalScopeEntries(activeProject);

  const compiledText = buildStructuredBrief(
    activeProject,
    activeClient?.name ?? 'Client',
    activeMeta.name,
    activeMeta
  );

  const briefText =
    activeMeta.briefDraft?.base === compiledText
      ? activeMeta.briefDraft.text
      : compiledText;

  const hasCosmeticEdits =
    activeMeta.briefDraft?.base === compiledText &&
    activeMeta.briefDraft.text !== compiledText;

  const slug =
    activeMeta.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'project-brief';

  return (
    <section className="br-fade-in mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="br-section-title">Project brief</h1>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSectionHeading('');
              setSectionContent('');
              setAddSectionOpen(true);
            }}
            className="br-btn-outline"
          >
            <PlusIcon size={15} />
            Add section
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile(briefText, `${slug}-brief.txt`)}
            className="br-btn-outline"
          >
            <DownloadIcon size={15} />
            Export .txt
          </button>
          <button
            type="button"
            onClick={exportActiveProject}
            className="br-btn-outline"
          >
            <DownloadIcon size={15} />
            Export backup
          </button>
          <CopyActionButton text={briefText} label="Copy brief" />
        </div>
      </div>

      {conditionalScope.length > 0 && (
        <div
          data-section="conditional-scope"
          className="rounded-[14px] border border-[#F3BC76]/85 bg-[#FFF0D9] px-5 py-4 text-[#1A1B1F]"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold text-[#1A1B1F]">
                  Requirements with conditions (awaiting confirmation)
                </h2>
                <span className="rounded-full border border-[#F3BC76] bg-white/80 px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1A1B1F]">
                  Pending confirmation
                </span>
              </div>
              <p className="text-[13px] text-[#43474F]">
                Held out of confirmed deliverables until explicitly confirmed by
                the client.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSection('analysis')}
              className="cursor-pointer rounded-full border border-[#D4D5CF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1B1F] transition-colors hover:border-[#1A1B1F] hover:bg-[#ECECE8]"
            >
              Review in Analysis
            </button>
          </div>
          <ul className="mt-3 space-y-1.5 text-[14px] text-[#1A1B1F]">
            {conditionalScope.map((entry) => (
              <li
                key={entry.itemId ?? entry.label}
                className="flex items-start gap-2"
              >
                <span
                  aria-hidden="true"
                  className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1A1B1F]/70"
                />
                <span>{entry.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Editable White Document Surface matching approved screenshot */}
      <div className="br-card bg-white p-2 sm:p-3">
        <label htmlFor="br-editable-brief" className="sr-only">
          Editable project brief
        </label>
        <textarea
          id="br-editable-brief"
          rows={Math.max(18, briefText.split('\n').length)}
          value={briefText}
          onChange={(e) => setBriefDraft(compiledText, e.target.value)}
          className="min-h-[42rem] w-full resize-y rounded-xl border-0 bg-white px-5 py-4 text-[15px] leading-7 text-[#1A1B1F] focus:outline-none"
        />
      </div>

      {hasCosmeticEdits && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#43474F]">
          <span>You&apos;ve edited this brief manually.</span>
          <button
            type="button"
            onClick={resetBriefDraft}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 font-semibold text-[#1A1B1F] hover:underline"
          >
            <RotateCcwIcon size={13} />
            Reset to generated brief
          </button>
        </div>
      )}

      {/* Custom added sections manager */}
      {activeMeta.customBriefSections.length > 0 && (
        <div className="br-card bg-white p-5">
          <h2 className="text-sm font-bold text-[#1A1B1F]">
            Custom brief sections
          </h2>
          <ul className="mt-3 space-y-2">
            {activeMeta.customBriefSections.map((sec) => (
              <li
                key={sec.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-[#E4E5E0] bg-[#F0F0EE] px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#1A1B1F]">
                    {sec.heading}
                  </p>
                  <p className="mt-0.5 text-xs text-[#43474F]">
                    {sec.content || 'To be confirmed'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete section ${sec.heading}`}
                  onClick={() => deleteBriefSection(sec.id)}
                  className="br-icon-btn hover:text-[#BA1A1A]"
                >
                  <TrashIcon size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-xs text-[#43474F]">
        Working draft generated deterministically from one authoritative project
        state. Unresolved fields remain explicitly marked “To be confirmed”.
      </p>

      {/* Add Section Modal */}
      <ModalDialog
        open={addSectionOpen}
        title="Add brief section"
        description="Append a custom section to this project's editable brief."
        onClose={() => setAddSectionOpen(false)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!sectionHeading.trim()) return;
            addBriefSection(sectionHeading, sectionContent);
            setAddSectionOpen(false);
          }}
        >
          <div>
            <label
              htmlFor="sec-heading"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Section heading
            </label>
            <input
              id="sec-heading"
              value={sectionHeading}
              onChange={(e) => setSectionHeading(e.target.value)}
              placeholder="e.g. Hosting & maintenance"
              className="br-input"
            />
          </div>
          <div>
            <label
              htmlFor="sec-content"
              className="mb-1 block text-sm font-semibold text-[#1A1B1F]"
            >
              Details
            </label>
            <textarea
              id="sec-content"
              rows={3}
              value={sectionContent}
              onChange={(e) => setSectionContent(e.target.value)}
              placeholder="Leave blank to mark as To be confirmed"
              className="br-input resize-y"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddSectionOpen(false)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!sectionHeading.trim()}
              className="br-btn-navy"
            >
              Add section
            </button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
