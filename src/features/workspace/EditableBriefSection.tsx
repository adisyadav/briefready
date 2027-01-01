'use client';

import { useState } from 'react';
import {
  DownloadIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  TrashIcon,
} from './icons';
import { downloadTextFile } from './persistence';
import { CopyActionButton, ModalDialog } from './primitives';
import { buildStructuredBrief, conditionalScopeEntries } from './selectors';
import { useWorkspaceContext } from './WorkspaceContext';

type ParsedBlock =
  | { kind: 'kicker'; text: string }
  | { kind: 'meta'; pairs: Array<{ label: string; value: string }> }
  | { kind: 'section'; heading: string; lines: string[] }
  | { kind: 'specs'; pairs: Array<{ label: string; value: string }> }
  | { kind: 'paragraph'; lines: string[] };

function parseBriefDocument(text: string): ParsedBlock[] {
  const rawBlocks = text
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0)
    )
    .filter((lines) => lines.length > 0);

  const blocks: ParsedBlock[] = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const lines = rawBlocks[i]!;
    if (i === 0 && lines.length === 1 && lines[0] === 'PROJECT BRIEF') {
      blocks.push({ kind: 'kicker', text: lines[0] });
      continue;
    }

    const first = lines[0]!;
    if (first.endsWith(':') && lines.length > 1) {
      blocks.push({
        kind: 'section',
        heading: first.slice(0, -1),
        lines: lines.slice(1),
      });
      continue;
    }

    const allKeyValue = lines.every((line) => /^[^•\-][^:]{1,48}:\s+.+$/.test(line));
    if (allKeyValue) {
      const pairs = lines.map((line) => {
        const colon = line.indexOf(':');
        return {
          label: line.slice(0, colon).trim(),
          value: line.slice(colon + 1).trim(),
        };
      });
      const isHeaderMeta =
        pairs.length <= 3 &&
        pairs.every((p) => /^(Client|Project)$/i.test(p.label));
      blocks.push({ kind: isHeaderMeta ? 'meta' : 'specs', pairs });
      continue;
    }

    blocks.push({ kind: 'paragraph', lines });
  }
  return blocks;
}

function renderSpecValue(value: string) {
  if (/^To be confirmed$/i.test(value.trim())) {
    return (
      <span className="inline-flex rounded-full bg-[#FFF0D9] px-2.5 py-0.5 text-[12px] font-semibold text-[#7A4D00]">
        To be confirmed
      </span>
    );
  }
  return <span className="text-[14.5px] text-[#1A1B1F]">{value}</span>;
}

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

  const [isEditing, setIsEditing] = useState(false);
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
            aria-pressed={isEditing}
            onClick={() => setIsEditing((v) => !v)}
            className={
              isEditing
                ? 'br-btn-sky'
                : 'br-btn-outline'
            }
          >
            <PencilIcon size={15} />
            {isEditing ? 'Done editing' : 'Edit'}
          </button>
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

      {/* Full-height Clean Document View OR Full-height Editable Mode */}
      {isEditing ? (
        <div className="br-card bg-white p-2 sm:p-3">
          <label htmlFor="br-editable-brief" className="sr-only">
            Editable project brief
          </label>
          <textarea
            id="br-editable-brief"
            rows={Math.max(18, briefText.split('\n').length + 2)}
            value={briefText}
            onChange={(e) =>
              setBriefDraft(compiledText, e.target.value.replace(/\r\n/g, '\n'))
            }
            className="w-full resize-y rounded-xl border-0 bg-white px-4 py-4 text-[15px] leading-7 text-[#1A1B1F] focus:outline-none sm:px-5"
          />
        </div>
      ) : (
        <article
          aria-label="Project brief document"
          className="br-card bg-white px-5 py-6 sm:px-8 sm:py-8"
        >
          <div className="space-y-6">
            {parseBriefDocument(briefText).map((block, bIdx) => {
              if (block.kind === 'kicker') {
                return (
                  <p
                    key={`kicker-${bIdx}`}
                    className="text-[11.5px] font-bold uppercase tracking-[0.12em] text-[#43474F]"
                  >
                    {block.text}
                  </p>
                );
              }

              if (block.kind === 'meta') {
                const projectRow = block.pairs.find((p) =>
                  /^Project$/i.test(p.label)
                );
                const clientRow = block.pairs.find((p) =>
                  /^Client$/i.test(p.label)
                );
                return (
                  <header
                    key={`meta-${bIdx}`}
                    className="border-b border-[#E4E5E0] pb-5"
                  >
                    {projectRow && (
                      <h2 className="br-heading break-words [overflow-wrap:anywhere] text-[22px] font-bold tracking-tight text-[#1A1B1F] sm:text-[26px]">
                        {projectRow.value}
                      </h2>
                    )}
                    <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[14px] text-[#43474F]">
                      {clientRow && (
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                          <strong className="font-semibold text-[#1A1B1F]">
                            Client:
                          </strong>{' '}
                          {clientRow.value}
                        </span>
                      )}
                      {block.pairs
                        .filter(
                          (p) => !/^(Client|Project)$/i.test(p.label)
                        )
                        .map((p) => (
                          <span
                            key={p.label}
                            className="min-w-0 break-words [overflow-wrap:anywhere]"
                          >
                            <strong className="font-semibold text-[#1A1B1F]">
                              {p.label}:
                            </strong>{' '}
                            {p.value}
                          </span>
                        ))}
                    </div>
                  </header>
                );
              }

              if (block.kind === 'specs') {
                return (
                  <section
                    key={`specs-${bIdx}`}
                    className="border-t border-[#E4E5E0] pt-5"
                  >
                    <h3 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[#43474F]">
                      Project specifications
                    </h3>
                    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                      {block.pairs.map((pair) => (
                        <div
                          key={pair.label}
                          className="min-w-0 rounded-xl border border-[#E8E9E4] bg-[#FAF9F6] px-4 py-3"
                        >
                          <dt className="text-[12px] font-semibold text-[#43474F]">
                            {pair.label}
                          </dt>
                          <dd className="mt-1 break-words [overflow-wrap:anywhere]">
                            {renderSpecValue(pair.value)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                );
              }

              if (block.kind === 'section') {
                const isBullets = block.lines.every((l) =>
                  /^[•\-]\s+/.test(l.trim())
                );
                const isConditional = /conditional|conditions/i.test(
                  block.heading
                );
                const isUnresolved = /unresolved|pending/i.test(block.heading);
                return (
                  <section
                    key={`sec-${bIdx}-${block.heading}`}
                    className={bIdx > 1 ? 'border-t border-[#E4E5E0] pt-5' : ''}
                  >
                    <h3 className="text-[16px] font-semibold text-[#1A1B1F]">
                      {block.heading}
                    </h3>
                    {isBullets ? (
                      <ul className="mt-2.5 space-y-2">
                        {block.lines.map((line, lIdx) => {
                          const clean = line.trim().replace(/^[•\-]\s+/, '');
                          return (
                            <li
                              key={lIdx}
                              className="flex items-start gap-2.5 text-[15px] leading-relaxed text-[#1A1B1F]"
                            >
                              <span
                                aria-hidden="true"
                                className={`mt-2 h-2 w-2 shrink-0 rounded-full ${
                                  isConditional
                                    ? 'bg-[#F3BC76]'
                                    : isUnresolved
                                      ? 'bg-[#FA8F65]'
                                      : 'bg-[#128770]'
                                }`}
                              />
                              <span>{clean}</span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <div className="mt-2 space-y-1.5 text-[15px] leading-relaxed text-[#1A1B1F]">
                        {block.lines.map((line, lIdx) => (
                          <p key={lIdx}>{line}</p>
                        ))}
                      </div>
                    )}
                  </section>
                );
              }

              return (
                <div
                  key={`para-${bIdx}`}
                  className="space-y-1.5 text-[15px] leading-relaxed text-[#1A1B1F]"
                >
                  {block.lines.map((line, lIdx) => (
                    <p key={lIdx}>{line}</p>
                  ))}
                </div>
              );
            })}
          </div>
        </article>
      )}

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
        Working draft built straight from your confirmed points. Open details
        stay marked “To be confirmed”.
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
