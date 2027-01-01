'use client';
import { useRef, type CSSProperties } from 'react';
import { BriefPreview } from '../BriefPreview';
import './outro.css';
import type { SectionProps } from './types';
import { useProgress } from './useProgress';

const REPO = 'https://github.com/adisyadav/briefready';

const FAQ = [
  ['What does the AI do here?', 'It reads the client’s message and proposes points, each with a quote, plus questions to ask. It decides nothing: a point counts as agreed only after you accept it.'],
  ['How do I know a quote is real?', 'Plain code, not the AI, checks that the quoted words are in the message. If they are not, the point is set aside and shown as a warning. The check cannot tell whether the words were understood correctly, so read each point.'],
  ['Where does the client’s message go?', 'To Groq, the outside AI provider, through this app’s server. Leave out anything you would not share with them. The built-in example uses no AI at all.'],
  ['Where is my brief kept?', 'In this browser. There is no account and no database. Use “Export backup” to keep a copy or open it on another computer.'],
  ['Does it message my client?', 'Not on its own. It drafts the questions; you copy them, or open them in WhatsApp or email and press send yourself. It does not read your inbox or chats.'],
  ['What happens when the client replies?', 'Paste the reply and you see what it would change. Tick the changes you agree with. The rest of the brief stays as it is.'],
];

// word, then left and top in % on wide screens, then left in % on phones
const WORDS: [string, number, number, number][] = [
  ['Nothing', 2, 8, 4], ['is', 47, 8, 66], ['agreed', 64, 27, 44], ['until', 26, 45, 6], ['you', 47, 62, 40], ['say so.', 68, 78, 48],
];

type Ink = '' | 'a' | 'b';
const W = 30, H = 40;
const box = (x: number, y: number, x0: number, y0: number, x1: number, y1: number, cut = 0) =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1 && Math.min(x - x0, x1 - x) + Math.min(y - y0, y1 - y) >= cut;

/** A message with quote marks, and a smaller reply under it. */
function chat(x: number, y: number): Ink {
  if ([7, 17].some((q) => box(x, y, q, 5, q + 4, 9) || box(x, y, q + 2, 10, q + 4, 11) || box(x, y, q + 1, 12, q + 3, 13))) return 'b';
  if (box(x, y, 0, 0, 29, 19, 3) || (y > 19 && x >= 5 && x <= 32 - y)) return 'a';
  if ([18, 21, 24].some((d) => box(x, y, d, 29, d + 1, 30))) return 'a';
  return box(x, y, 14, 24, 29, 35, 2) || (y > 35 && x <= 26 && x >= y - 13) ? 'b' : '';
}

/** A page with a folded corner, three marked lines and a tick. */
function page(x: number, y: number): Ink {
  const far = (x - 21) ** 2 + (y - 31) ** 2;
  if (far <= 68) {
    const tick = x <= 20 ? x + 14 : 54 - x;
    return x >= 17 && x <= 26 && y <= tick && y >= tick - 1 ? '' : 'b';
  }
  if (far <= 92 || !box(x, y, 1, 0, 28, 36) || x - y > 20) return '';
  if (x >= 20 && y <= 8) return 'b';
  const line = [12, 17, 22].findIndex((l) => y === l || y === l + 1);
  if (line < 0 || x < 5) return 'a';
  return x <= 7 ? 'b' : x >= 10 && x <= [24, 20, 11][line] ? '' : 'a';
}

const draw = (shape: typeof chat) => {
  const cells = Array.from({ length: W * H }, (_, i) => ({ x: i % W, y: Math.floor(i / W), ink: shape(i % W, Math.floor(i / W)) })).filter((c) => c.ink);
  const path = (ink: Ink) => cells.filter((c) => c.ink === ink).map((c) => `M${c.x} ${c.y}h1v1h-1z`).join('');
  return { a: path('a'), b: path('b'), glints: cells.filter((c) => (c.x * 17 + c.y * 31 + c.x * c.y) % 13 === 0) };
};
const FIGURES = { chat: draw(chat), page: draw(page) };

function Figure({ name }: { name: keyof typeof FIGURES }) {
  const { a, b, glints } = FIGURES[name];
  return (
    <svg className={`o-fig o-fig-${name}`} viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <pattern id={`o-${name}`} width="1" height="1" patternUnits="userSpaceOnUse"><path d="M.4 .18h.2v.22h.22v.2h-.22v.22h-.2v-.22h-.22v-.2h.22z" fill="#fff" /></pattern>
      <path d={a} fill="#a3bda3" /><path d={a} fill={`url(#o-${name})`} />
      <path d={b} fill="#ffbfa6" />
      {glints.map(({ x, y, ink }) => <rect key={`${x} ${y}`} x={x} y={y} width="1" height="1" fill={ink === 'a' ? '#ffbfa6' : '#fff'} style={{ animationDelay: `${-((x * 7 + y * 11) % 40) / 10}s` }} />)}
    </svg>
  );
}

function Words() {
  const track = useRef<HTMLDivElement>(null);
  useProgress(track, (p) => {
    const still =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.body.hasAttribute('data-lp-still');
    track.current?.style.setProperty('--p', still ? '1' : String(p));
  });
  return (
    <div className="o-track" ref={track}>
      <p className="o-words">
        {WORDS.map(([word, x, y, m], i) => <span key={word} style={{ '--i': i, '--x': `${x}%`, '--y': `${y}%`, '--m': `${m}%`, '--from': i % 2 ? '14vw' : '-14vw' } as CSSProperties}>{word} </span>)}
      </p>
    </div>
  );
}

export function Outro({ onPaste, onExample }: SectionProps) {
  return (
    <>
      <div className="o-demo"><BriefPreview onOpen={onExample} /></div>

      <section className="o-faq" aria-labelledby="o-faq-title">
        <div className="o-faq-head">
          <p className="lp-hand">FAQ</p>
          <h2 id="o-faq-title">Fair things to ask before you paste</h2>
        </div>
        <div>
          {FAQ.map(([q, a]) => <details key={q}><summary>{q}<i aria-hidden /></summary><p>{a}</p></details>)}
        </div>
      </section>

      <Words />

      <footer className="o-end">
        <Figure name="chat" />
        <div className="o-mid">
          <section className="o-card" aria-labelledby="o-end-title">
            {['tl', 'tr', 'bl', 'br'].map((c) => <span key={c} className={`lp-dot o-${c}`} aria-hidden />)}
            <h2 id="o-end-title">Got a vague message?</h2>
            <p className="lp-hand">Paste it and see what was really said</p>
            <div className="o-acts">
              <button type="button" className="lp-cta" onClick={onPaste}><i aria-hidden>↗</i><span>Paste a message</span></button>
              <button type="button" className="o-link" onClick={onExample}>Open the example</button>
            </div>
          </section>
          <div className="o-minis">
            <div><button type="button" onClick={onPaste}>Paste a message</button><button type="button" onClick={onExample}>Made-up example</button></div>
            <div><a href={REPO}>Code on GitHub</a><a href={`${REPO}#readme`}>How it works</a></div>
            <div><p>BriefReady</p><p className="o-note">A brief is a working draft, not proof that your client agrees</p></div>
          </div>
        </div>
        <Figure name="page" />
      </footer>
    </>
  );
}
