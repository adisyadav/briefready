'use client';
import { useRef, type CSSProperties } from 'react';
import './pinned.css';
import { activeItems, categoryOf, missingDecisions, suggestions } from '../selectors';
import type { SectionProps } from './types';
import { useProgress } from './useProgress';

const STATEMENT = [
  'Paste the message your client sent. AI picks out the points, and plain code checks that every quote really appears in what they wrote.',
  'You see what is agreed, what is vague and what nobody mentioned. Then you ask, they reply, and nothing changes until you approve it.',
];
const CHIPS = [
  'Make it modern', 'Need it soon', 'Nothing too fancy', 'Maybe later', 'You know what I mean', 'Was that a yes?',
  'Which message said that?', 'Who writes the text?', 'I thought it was included', 'Budget is sort of flexible', 'What counts as done?', 'Didn’t we discuss this?',
];
/** The scroll animation runs only here; everywhere else the CSS shows the finished state. */
const MOTION = '(min-width: 1000px) and (min-height: 600px) and (prefers-reduced-motion: no-preference)';

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (n: number) => 1 - (1 - n) ** 3;

export function Pinned({ demo }: SectionProps) {
  const root = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  // Each part has its own start and end, so positions are measured here rather than taken from the hook.
  useProgress(root, () => {
    if (!root.current || !text.current || !track.current || !grid.current) return;
    const on =
      window.matchMedia(MOTION).matches &&
      !document.body.hasAttribute('data-lp-still');
    const vh = window.innerHeight;
    const set = (el: HTMLElement, name: string, n: number) => {
      if (on) el.style.setProperty(name, n.toFixed(3));
      else el.style.removeProperty(name);
    };
    const each = (parent: HTMLElement, selector: string, value: (i: number) => number) =>
      parent.querySelectorAll<HTMLElement>(selector).forEach((el, i) => set(el, '--k', value(i)));

    const t = text.current.getBoundingClientRect();
    const words = text.current.querySelectorAll('.p-word').length;
    const read = clamp((vh * 0.9 - t.top) / Math.max(1, t.height + vh * 0.15)) * (words + 8);
    each(text.current, '.p-word', (i) => clamp((read - i) / 8));

    const s = track.current.getBoundingClientRect();
    const p = clamp(-s.top / Math.max(1, s.height - vh));
    set(track.current, '--open', ease(clamp((vh * 0.9 - s.top) / (vh * 0.6))));
    set(track.current, '--p', p);
    each(track.current, '.p-big', (i) =>
      i === 0
        ? 0.4 + 0.6 * ease(clamp((p + 0.1) / 0.25))
        : 0.2 + 0.8 * ease(clamp((p - 0.36) / 0.26))
    );
    each(track.current, '.p-pop', (i) => ease(clamp((p - 0.02 - i * 0.028) / 0.12)));

    const g = grid.current.getBoundingClientRect();
    set(grid.current, '--k', ease(clamp((vh * 1.05 - g.top) / (vh * 0.6))));
  });

  const points = activeItems(demo);
  const title = (c: 'confirmed' | 'unclear' | 'excluded') => points.find((i) => categoryOf(demo, i) === c)?.title;
  const cards = [
    { name: 'Confirmed', means: 'Said clearly, with a quote', example: title('confirmed'), color: 'lime' },
    { name: 'Unclear', means: 'Said, but still open', example: title('unclear'), color: 'sand' },
    { name: 'Missing', means: 'Not mentioned at all', example: missingDecisions(demo)[0]?.title, color: 'coral' },
    { name: 'Excluded', means: 'They said no. Listed separately', example: title('excluded'), color: 'steel' },
    { name: 'Suggested', means: 'An AI idea. Listed separately', example: suggestions(demo)[0]?.title, color: 'sky' },
  ];

  return (
    <div ref={root}>
      <section className="p-what">
        <h2 className="lp-hand p-label">What is BriefReady?</h2>
        <div ref={text} className="p-statement">
          {STATEMENT.map((line) => (
            <p key={line}>{line.split(' ').map((word, i) => <span key={i}><span className="p-word">{word}</span> </span>)}</p>
          ))}
        </div>
      </section>

      <section ref={track} className="p-track" aria-label="What makes client messages hard">
        <div className="p-scene">
          <div className="p-blur" aria-hidden="true" />
          <div className="p-frame" aria-hidden="true"><i /><i /><i /><i /><b /><b /><b /><b /></div>
          <h2 className="p-big p-first">Too many maybes</h2>
          <ul className="p-chips">
            {CHIPS.map((chip, i) => (
              <li key={chip}>
                {i === 0 && <span className="p-paren p-pop" aria-hidden="true">(</span>}
                <span className="p-chip p-pop">{chip}</span>
                {i === CHIPS.length - 1 && <span className="p-paren p-pop" aria-hidden="true">)</span>}
              </li>
            ))}
          </ul>
          <p className="p-big p-last">hiding in one friendly message</p>
        </div>
      </section>

      <section className="p-kinds" aria-label="The five kinds of point">
        <div ref={grid} className="p-grid">
          <div className="p-lines" aria-hidden="true">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => <i key={`v${n}`} className="p-v" style={{ '--n': n } as CSSProperties} />)}
            {[0, 1, 2, 3].map((n) => <i key={`h${n}`} className="p-h" style={{ '--n': n } as CSSProperties} />)}
          </div>
          <ul className="p-cards">
            {cards.map((c) => (
              <li key={c.name} className="p-card">
                <i style={{ background: `var(--${c.color})` }} />
                <h3>{c.name}</h3>
                <p>{c.means}</p>
                {c.example && <strong>{c.example}</strong>}
              </li>
            ))}
          </ul>
          <p className="p-stat p-stat-a"><b>3+2</b> kinds of point</p>
          <p className="p-stat p-stat-b"><b>1</b> rule</p>
          <p className="p-stat p-stat-c">no quote,<br />no Confirmed</p>
        </div>
        <p className="p-note">The examples on the cards come from a made-up restaurant message.</p>
      </section>
    </div>
  );
}
