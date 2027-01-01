'use client';

import type { ProjectState, Source } from '@/lib/contracts';
import { FileTextIcon } from './icons';
import { buildHighlightSegments, highlightsForSource } from './selectors';

/**
 * Mandatory natural inline rectangular source-text highlighter.
 * Preserves verbatim client wording, spacing, and punctuation using exact
 * UTF-16 offsets. Never uses pill shapes, badges, or invented highlights
 * for Missing decisions.
 */
export function SourceHighlighter({
  project,
  source,
  heading,
  activeItemId,
  onSelectItem,
}: {
  project: ProjectState;
  source: Source;
  heading: string;
  activeItemId: string | null;
  onSelectItem: (itemId: string) => void;
}) {
  const spans = highlightsForSource(project, source);
  const segments = buildHighlightSegments(source.text, spans);

  return (
    <section
      aria-label={heading}
      className="br-card bg-white px-6 py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="br-card-title flex items-center gap-2 text-[#1A1B1F]">
          <FileTextIcon size={16} className="shrink-0 text-[#1A1B1F]" />
          <span>{heading}</span>
        </h2>
        {spans.length > 0 && (
          <div className="flex items-center gap-3 text-[12.5px] text-[#43474F]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-4 rounded-[2px] border border-[#D4D5CF] bg-[#E2ECE0]" />
              Confirmed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-4 rounded-[2px] border border-[#D4D5CF] bg-[#FFF0D9]" />
              Unclear
            </span>
          </div>
        )}
      </div>

      <p className="mt-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[15px] leading-8 text-[#1A1B1F] sm:text-[16px]">
        {segments.map((seg) => {
          if (!seg.highlight) {
            return <span key={`${seg.start}-${seg.end}`}>{seg.text}</span>;
          }
          const hl = seg.highlight;
          const isActive = activeItemId === hl.itemId;
          return (
            <mark
              key={`${seg.start}-${seg.end}`}
              className={`br-hl ${
                hl.kind === 'confirmed' ? 'br-hl-confirmed' : 'br-hl-unclear'
              }`}
              data-active={isActive}
              tabIndex={0}
              role="button"
              aria-label={`${seg.text} — ${hl.kind} requirement: ${hl.title}`}
              onClick={() => onSelectItem(hl.itemId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectItem(hl.itemId);
                }
              }}
            >
              {seg.text}
            </mark>
          );
        })}
      </p>
    </section>
  );
}
