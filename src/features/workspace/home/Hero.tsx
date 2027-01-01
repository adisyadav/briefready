'use client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import './hero.css';
import type { SectionProps } from './types';

const FIRST = 'A clear brief for your';
const PHRASES = ['next client', 'website project', 'logo request', 'messy inbox', 'redesign job'];
const LABELS = ['Confirmed', 'Unclear', 'Missing', 'Excluded', 'Suggested'];
const SEEN = 'briefready:intro';
const COUNT_MS = 1150;
const LOADER_MS = 1600;
const PHRASE_MS = 3500;

type Tile = { x: number; y: number; r: number; shape: string; color: string };
const tile = (x: number, y: number, shape: string, color: string, r = 0): Tile => ({ x, y, r, shape, color });
const TILES: Tile[] = [
  tile(0, 0, 'circle', 'lime'), tile(0, 1, 'quarter', 'sand'), tile(0, 2, 'square', 'sky'),
  tile(1, 0.5, 'square', 'coral'), tile(1, 1.5, 'triangle', 'sage'),
  tile(2, 0, 'leaf', 'sky'), tile(2, 1, 'square', 'lemon'), tile(2, 2, 'quarter', 'lime', 1),
  tile(3, 0, 'square', 'sage'), tile(3, 1, 'diamond', 'coral'), tile(3, 2, 'square', 'lime'),
  tile(4, 0.35, 'arch', 'sand'), tile(4, 1.35, 'square', 'sky'),
  tile(5, 0, 'square', 'lemon'), tile(5, 2, 'quarter', 'sage', 2),
  tile(6, 0, 'triangle', 'lime', 1), tile(6, 1, 'square', 'sand'), tile(6, 2, 'circle', 'sky'),
  tile(7, 0, 'leaf', 'coral', 1), tile(7, 1, 'square', 'sage'), tile(7, 2, 'square', 'lemon'),
  tile(8.4, 0, 'square', 'sky'), tile(10, 0, 'quarter', 'lime', 3),
  tile(8, 1, 'diamond', 'lime'), tile(9, 1, 'notch', 'coral'), tile(10, 1, 'circle', 'lemon'),
  tile(8.6, 2, 'arch', 'sage', 1), tile(9.6, 2, 'square', 'sand'),
];

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const vars = (v: Record<string, string | number>) => v as CSSProperties;
const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function introSeen() {
  try { return sessionStorage.getItem(SEEN) !== null; } catch { return true; }
}

/** Two neighbours trade places and one other shape makes a quarter turn. */
function shuffle(tiles: Tile[]) {
  const a = pick(tiles);
  const b = pick(tiles.filter((t) => t !== a && Math.hypot(t.x - a.x, t.y - a.y) < 1.6));
  const turn = pick(tiles.filter((t) => t !== a && t !== b && t.shape !== 'square' && t.shape !== 'circle'));
  return tiles.map((t) => {
    if (t === a) return { ...t, x: b.x, y: b.y };
    if (t === b) return { ...t, x: a.x, y: a.y };
    return t === turn ? { ...t, r: t.r + 1 } : t;
  });
}

/** A hand-drawn tick over an underline: the client's words, checked. */
function Mark() {
  return (
    <svg viewBox="0 0 48 48" className="h-mark" aria-hidden>
      <path pathLength={1} d="M9 23c4 2 7 6 9 10C21 21 28 12 40 7" />
      <path pathLength={1} d="M8 42c10-4 21-5 33-3" />
    </svg>
  );
}

function Loader({ onDone }: { onDone: (skipped: boolean) => void }) {
  const count = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    try { sessionStorage.setItem(SEEN, '1'); } catch { /* storage blocked: the intro just plays again */ }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const p = Math.min(1, Math.max(0, (now - start) / COUNT_MS));
      if (count.current) count.current.textContent = `${String(Math.round(p * (2 - p) * 100)).padStart(3, '0')} %`;
      if (p < 1) frame = requestAnimationFrame(step);
    });
    // a timer, not animationend, so the page is always released
    const timer = setTimeout(() => done.current(false), LOADER_MS);
    const skip = () => done.current(true);
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, skip, { passive: true }));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, skip));
    };
  }, []);
  return (
    <div className="h-loader" aria-hidden>
      <i /><i /><i /><i />
      <div className="h-frame"><b /><b /><b /><b /><Mark /></div>
      <span ref={count} className="lp-hand">000 %</span>
    </div>
  );
}

export function Hero({ onPaste, onExample }: SectionProps) {
  // only ever rendered in the browser, so these can be read straight away
  const [calm] = useState(lessMotion);
  const [loading, setLoading] = useState(() => !calm && !introSeen());
  const [wait, setWait] = useState(loading ? COUNT_MS : 0);
  const [paused, setPaused] = useState(false);
  const [turn, setTurn] = useState(0);
  const [tiles, setTiles] = useState(TILES);
  const still = calm || paused;
  const phrase = PHRASES[turn % PHRASES.length];
  const phraseWait = turn === 0 ? wait : 0;

  useEffect(() => {
    if (still) return;
    const timer = setTimeout(() => setTurn(turn + 1), PHRASE_MS + phraseWait);
    return () => clearTimeout(timer);
  }, [still, turn, phraseWait]);

  useEffect(() => {
    if (still || loading) return;
    let timer: ReturnType<typeof setInterval>;
    // let the tiles land first
    const start = setTimeout(() => { timer = setInterval(() => setTiles(shuffle), 1500); }, 1400);
    return () => { clearTimeout(start); clearInterval(timer); };
  }, [still, loading]);

  // Share paused/reduced-motion state across all landing sections so nothing stays mid-blur.
  useEffect(() => {
    document.body.toggleAttribute('data-lp-still', still);
    window.dispatchEvent(new Event('resize'));
    return () => {
      document.body.removeAttribute('data-lp-still');
    };
  }, [still]);

  // the header slides away going down the page and returns going up
  useEffect(() => {
    if (still) {
      document.body.removeAttribute('data-h-away');
      return;
    }
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 6) return;
      document.body.toggleAttribute('data-h-away', y > last && y > 160);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); document.body.removeAttribute('data-h-away'); };
  }, [still]);

  return (
    <section className="h-hero" data-still={still || undefined} style={vars({ '--w': `${wait}ms` })}>
      {loading && <Loader onDone={(skipped) => { setLoading(false); if (skipped) setWait(0); }} />}

      <div className="h-head">
        <h1 className="h-title" aria-label={`${FIRST} ${PHRASES[0]}`}>
          <span aria-hidden="true" className="h-line">{FIRST}{' '}</span>
          <span aria-hidden="true" key={turn} className="h-line h-phrase" style={vars({ '--w': `${phraseWait}ms` })}>
            {[...phrase].map((letter, i) => <span key={i} style={vars({ '--i': i })}>{letter}</span>)}
          </span>
        </h1>
        <div className="h-intro">
          <p>Paste what your client wrote. AI suggests the points, then plain code checks that each quote really is in the message.</p>
          <div className="h-actions">
            <button type="button" className="lp-cta" onClick={onPaste}><i aria-hidden>↗</i><span>Paste a message</span></button>
            <button type="button" className="lp-cta h-alt" onClick={onExample}><i aria-hidden>↗</i><span>See an example</span></button>
          </div>
        </div>
      </div>

      <div className="h-stage">
        <div className="h-row" aria-hidden>
          <div className="h-band">
            {tiles.map((t, i) => (
              <i key={i} className={`h-tile h-${t.shape}`} data-far={t.x < 3 || t.x > 7 || undefined}
                style={vars({ '--x': t.x, '--y': t.y, '--r': t.r, '--c': `var(--${t.color})`, '--i': i })} />
            ))}
            <i className="h-tile h-circle h-seal" style={vars({ '--x': 5, '--y': 1, '--r': 0, '--c': 'var(--coral)', '--i': 14 })}><Mark /></i>
            {LABELS.map((label) => <span key={label} className="h-label"><i className="lp-dot" />{label}</span>)}
          </div>
        </div>
        <div className="h-grid">
          {!calm && <button type="button" onClick={() => setPaused(!paused)}>{paused ? 'Play motion' : 'Pause motion'}</button>}
        </div>
      </div>
    </section>
  );
}
