'use client';
import Image from 'next/image';
import shot from './home/dashboard.png';

/** A picture of the tool with the made-up example open. */
export function BriefPreview({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="border-t border-[var(--line)] px-6 py-24" aria-labelledby="preview-title">
      <div className="mx-auto max-w-[77rem]">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h2 id="preview-title" className="huge">BriefReady in action.</h2>
            <p className="soft mt-4 text-lg">From requirements to readiness, all in one workspace.</p>
          </div>
          <button type="button" className="btn btn-ink btn-xl" onClick={onOpen}>Open the example</button>
        </div>
        <div className="preview-window mt-12">
          <div>
            <Image
              src={shot}
              alt="The BriefReady workspace showing the made-up restaurant request with its quoted points"
              unoptimized
              className="block h-auto w-full"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
