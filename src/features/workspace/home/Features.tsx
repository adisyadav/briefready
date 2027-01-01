'use client';
import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import type { ProjectState } from '@/lib/contracts';
import { buildProposalFromReply, compileArtifacts, updateItemManually } from '@/lib/engine';
import type { Category } from '@/components/ui';
import { exampleReplyDraft, exampleReplySource } from '../example';
import { activeItems, categoryOf, hasOpenFlag, highlightsFor, missingDecisions, resolveDecisionPriority, suggestions } from '../selectors';
import type { SectionProps } from './types';
import { useProgress } from './useProgress';
import './features.css';

const css = (vars: Record<string, string | number>) => vars as CSSProperties;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function Features({ demo }: SectionProps) {
  return (
    <>
      <Stack demo={demo} />
      <Tiles />
      <Loop />
    </>
  );
}

/* 1. Cards that slide over each other */

const CARDS = [
  { color: '--coral', title: 'See the words behind every point', text: 'Each point keeps the exact phrase it came from, marked in your client’s message.', list: ['Quotes, not guesses', 'Checked by plain code, not by AI', 'No matching quote, no agreed point'], Mock: Message },
  { color: '--sage', title: 'Tell a yes from a maybe', text: 'Points are shown as Confirmed, Unclear or Missing, so a passing thought never turns into a promise.', list: ['Three groups up front', 'What the client refused, listed separately', 'AI suggestions kept apart'], Mock: Points },
  { color: '--sky', title: 'Ask the right questions, in the right order.', text: 'Clarification questions are organised by High, Medium and Low priority, helping you resolve the most important uncertainties first.', list: ['High priority on top', 'Note the answers you already know', 'Copy the questions as one message'], Mock: Questions },
  { color: '--lime', title: 'Approve every change yourself', text: 'Paste the client’s reply and see what it changes. Nothing moves until you say so.', list: ['Old wording next to new', 'A quote with each change', 'Untick what you don’t want'], Mock: Changes },
  { color: '--steel', title: 'Leave with a brief you can send', text: 'Accepted points become plain text you can reword, copy and paste anywhere.', list: ['Editable project brief', 'Deliverables checklist', 'What is not included'], Mock: Brief },
];

function Stack({ demo }: { demo: ProjectState }) {
  const list = useRef<HTMLOListElement>(null);
  // only sets variables; the CSS uses them where there is room for the effect
  useProgress(list, () => {
    const cards = [...(list.current?.children ?? [])] as HTMLElement[];
    const stop = cards[0] ? parseFloat(getComputedStyle(cards[0]).top) || 0 : 0;
    const boxes = cards.map((c) => c.getBoundingClientRect());
    const away = boxes.map((b) => clamp((b.top - stop) / (b.height + 28)));
    cards.forEach((card, i) => {
      card.style.setProperty('--away', away[i]!.toFixed(3));
      card.style.setProperty('--depth', away.slice(i + 1).reduce((sum, a) => sum + 1 - a, 0).toFixed(3));
    });
  });
  return (
    <section className="f-stack" aria-labelledby="f-stack-title">
      <h2 id="f-stack-title" className="f-h2">One message in,<br />a clear brief out</h2>
      <ol ref={list}>
        {CARDS.map(({ color, title, text, list: lines, Mock }, i) => (
          <li key={title}>
            <article className="f-card" style={css({ '--c': `var(${color})` })}>
              <div className="f-copy">
                <p className="lp-hand f-count">{i + 1}<small>/{CARDS.length}</small></p>
                <h3>{title}</h3>
                <p>{text}</p>
                <List lines={lines} />
              </div>
              <div className="f-side"><Mock demo={demo} /></div>
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}

const List = ({ lines }: { lines: string[] }) => <ul className="f-list">{lines.map((l) => <li key={l}>{l}</li>)}</ul>;

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="f-panel">
    <p className="f-panel-top"><strong>{title}</strong><span>Made-up example</span></p>
    {children}
  </div>
);

function Message({ demo }: { demo: ProjectState }) {
  const source = demo.sources[0]!;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const h of highlightsFor(demo, source).sort((a, b) => a.start - b.start)) {
    if (h.start < at) continue;
    parts.push(source.text.slice(at, h.start), <mark key={h.start} className={`f-mark cat-${h.category}`}>{source.text.slice(h.start, h.end)}</mark>);
    at = h.end;
  }
  return <Panel title="Original request"><p className="f-message">{parts}{source.text.slice(at)}</p></Panel>;
}

// The next mocks copy what the dashboard shows: three category cards, then High / Medium / Low questions.
function Points({ demo }: { demo: ProjectState }) {
  const items = activeItems(demo);
  const missing = missingDecisions(demo);
  const of = (c: Category) => items.filter((i) => categoryOf(demo, i) === c);
  const groups: [Category, string, number, string | undefined][] = [
    ['unclear', 'Unclear', of('unclear').length, of('unclear')[0]?.title],
    ['confirmed', 'Confirmed', of('confirmed').length, of('confirmed')[0]?.title],
    ['missing', 'Missing', missing.length, missing[0]?.question],
  ];
  return (
    <Panel title="Requirement analysis">
      <ul className="f-cats">{groups.map(([c, name, count]) => <li key={c} className={`cat-${c}`}><b>{name}</b><span>{count} {count === 1 ? 'item' : 'items'}</span></li>)}</ul>
      <ul className="f-rows">{groups.map(([c, name, , title]) => title && <li key={c} className="f-row"><span className={`tag cat-${c}`}>{name}</span><b>{title}</b></li>)}</ul>
      <p className="f-aside">Also listed separately: Excluded ({of('excluded').length}) · Suggestions ({suggestions(demo).length})</p>
    </Panel>
  );
}

function Questions({ demo }: { demo: ProjectState }) {
  const order = { high: 0, medium: 1, low: 2 };
  const questions = demo.decisions
    .filter((d) => d.status === 'open')
    .map((d) => ({ id: d.id, text: d.question, priority: resolveDecisionPriority(demo, d) }))
    .sort((x, y) => order[x.priority] - order[y.priority]);
  return (
    <Panel title="Questions for client">
      <ol className="f-rows">
        {questions.slice(0, 3).map((q) => (
          <li key={q.id} className="f-q" data-priority={q.priority}>
            <b>{q.text}</b>
            <span className="f-chips"><span className="f-prio">{q.priority[0]!.toUpperCase() + q.priority.slice(1)}</span><span className="f-answer">Record answer</span></span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function Changes({ demo }: { demo: ProjectState }) {
  const rows = useMemo(() => {
    const built = buildProposalFromReply({ project: demo, source: exampleReplySource(demo.updatedAt), replyDraft: exampleReplyDraft(demo), proposalId: 'home' });
    return !built.ok ? [] : built.value.changes.flatMap((c) => {
      if (c.type === 'add_item') return [{ label: 'Added', before: '', title: c.item.title, quote: c.item.evidence[0]?.quote }];
      if (c.type === 'update_item') return [{ label: 'Revised', before: demo.items.find((i) => i.id === c.itemId)?.title, title: c.next.title, quote: c.next.evidence?.[0]?.quote }];
      if (c.type === 'resolve_decision') return [{ label: 'Answered', before: '', title: `${demo.decisions.find((d) => d.id === c.decisionId)?.title}: ${c.nextAnswer.text}`, quote: c.nextAnswer.evidence?.[0]?.quote }];
      return [];
    });
  }, [demo]);
  return (
    <Panel title="Review proposed changes">
      <ul className="f-rows">
        {rows.map((r) => (
          <li key={r.label} className="f-change"><i aria-hidden="true" /><div><small>{r.label}</small>{r.before && <del>{r.before}</del>}<b>{r.title}</b>{r.quote && <small>Client quote: “{r.quote}”</small>}</div></li>
        ))}
      </ul>
      <p className="f-actions"><span>Approve {rows.length} {rows.length === 1 ? 'change' : 'changes'}</span></p>
    </Panel>
  );
}

function Brief({ demo }: { demo: ProjectState }) {
  const blocks = useMemo(() => {
    let project = demo;
    // the brief as it reads once the quoted points are accepted
    for (const item of activeItems(demo).filter((i) => !hasOpenFlag(demo, i.id))) {
      const next = updateItemManually({ project, now: demo.updatedAt, revisionId: `home-${item.id}`, itemId: item.id, patch: { reviewStatus: 'reviewed' } });
      if (next.ok) project = next.value;
    }
    const out = compileArtifacts(project);
    return out.ok ? out.value.brief.split('\n\n').map((b) => b.split('\n')).filter(([head]) => !head?.startsWith('Pending')) : [];
  }, [demo]);
  return (
    <Panel title="Project brief">
      <div className="f-brief">
        {blocks.slice(0, 3).map(([head, ...lines]) => <div key={head}><strong>{head}</strong>{lines.map((l) => <p key={l}>{l}</p>)}</div>)}
      </div>
      <p className="f-actions"><span>Copy brief</span></p>
    </Panel>
  );
}

/* 2. Coloured tiles. Each shape's parts start moved by --from, settle when seen, and move again on hover. */

const part = (from: string, i = 0) => ({ style: css({ '--from': from, '--i': i }) });
const GROUPS: { tag: string; line: string; tiles: [string, string, ReactNode][] }[] = [
  { tag: 'Read', line: 'Turn a message into a brief', tiles: [
    ['Quote check', '--sky', <>{[0, 100].map((x, i) => <path key={x} d={`M${x} 100V45A45 45 0 0 1 ${x + 45} 0h40v35a20 20 0 0 0-20 20h20v45z`} {...part(`translateY(${i ? 45 : -45}%)`, i)} />)}</>],
    ['Clear labels', '--steel', <><circle cx="24" cy="76" r="24" {...part('translateY(-52px)')} /><path d="M52 100V52h44v48z" {...part('translateY(-26px)', 1)} /><path d="m126 48 26 26-26 26-26-26z" {...part('translateY(-52px) rotate(90deg)', 2)} /><path d="M156 100a24 24 0 0 1 48 0z" {...part('translateY(-26px) rotate(180deg)', 3)} /><path d="m208 100 24-48 24 48z" {...part('translateY(-52px)', 4)} /></>],
    ['Editable brief', '--coral', <>{[170, 120, 150, 70].map((w, i) => <rect key={w} y={i * 26} width={w} height="20" {...part(`translateX(${i % 2 ? 40 : -14}px) scaleX(${i % 2 ? 1.3 : 0.6})`, i)} />)}</>],
    ['Deliverables checklist', '--lime', <><path d="m0 52 22-22 30 30-22 22z" {...part('translate(-12px,-24px)')} /><path d="m30 82 80-80 22 22-80 80z" {...part('translate(34px,-10px)', 1)} /></>],
  ] },
  { tag: 'Agree', line: 'Turn a reply into an agreed change', tiles: [
    ['Questions by priority', '--lemon', <>{[100, 74, 48, 22].map((h, i) => <path key={h} d={`M${i * 44} 100V${100 - h}h44v${h}z`} {...part(`scaleY(${[0.22, 0.65, 1.5, 4][i]})`, i)} />)}</>],
    ['Reply changes', '--sand', <><path d="M0 50a50 50 0 0 1 100 0z" {...part('translateX(50px)')} /><path d="M50 54a50 50 0 0 0 100 0z" {...part('translateX(-50px)', 1)} /></>],
    ['Unsure changes wait', '--sage', <><g {...part('rotate(180deg)')}><path d="M0 0h84L42 50z" /><path d="M0 100h84L42 50z" /></g></>],
  ] },
  { tag: 'Keep', line: 'Hold on to your work', tiles: [
    ['Saved in your browser', '--coral', <><path fillRule="evenodd" d="M0 0h150v100H0zM14 26v60h122V26z" {...part('none')} /><circle cx="44" cy="56" r="20" {...part('translateX(62px)', 1)} /></>],
    ['Save as a file', '--sky', <><path d="M0 60h24v18h72V60h24v40H0z" {...part('none')} /><path d="M46 0h28v30h20L60 66 26 30h20z" {...part('translateY(-22px)', 1)} /></>],
    ['Open it again', '--lime', <>{[0, 1, 2].map((i) => <path key={i} d={`M${i * 40} 0h34l36 50-36 50h-34l36-50z`} {...part(`translateX(${i * 18 - 18}px)`, i)} />)}</>],
  ] },
];

function Tiles() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => seen.forEach((e) => {
      if (e.isIntersecting) { e.target.setAttribute('data-in', ''); watch.unobserve(e.target); }
    }), { threshold: 0.25 });
    root.current?.querySelectorAll('.f-tile').forEach((t) => watch.observe(t));
    return () => watch.disconnect();
  }, []);
  return (
    <section ref={root} className="f-tiles" aria-label="All features">
      {GROUPS.map((g) => (
        <div key={g.tag} className="f-group">
          <div className="f-lead"><span className="f-pill">{g.tag}</span><h2>{g.line}</h2></div>
          <ul>
            {g.tiles.map(([name, color, shape]) => (
              <li key={name} className="f-tile" style={css({ '--c': `var(${color})` })}>
                <h3>{name}</h3>
                <svg viewBox="0 0 260 100" aria-hidden="true">{shape}</svg>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/* 3. Three cards turning on a big wheel */

const STEPS = [
  { color: '--sand', name: 'Paste', list: ['Drop in the client’s message as it is.', 'AI proposes the points.', 'Plain code checks each quote.'] },
  { color: '--sage', name: 'Check and ask', list: ['Accept the points that are right.', 'See what is unclear or missing.', 'Copy the questions for your client.'] },
  { color: '--coral', name: 'Reply and approve', list: ['Paste what the client wrote back.', 'Approve the changes you agree with.', 'Copy the updated brief.'] },
];

function Loop() {
  const track = useRef<HTMLElement>(null);
  const wheel = useRef<HTMLOListElement>(null);
  useProgress(track, (p) => {
    const t = clamp((p - 0.05) / 0.9) * (STEPS.length - 1);
    // rest on each card for a moment, then turn to the next
    const f = clamp(((t % 1) - 0.15) / 0.7);
    wheel.current?.style.setProperty('--turn', (Math.floor(t) + f * f * (3 - 2 * f)).toFixed(4));
  });
  return (
    <section ref={track} className="f-loop" aria-labelledby="f-loop-title">
      <div className="f-pin">
        <h2 id="f-loop-title" className="f-h2">Three steps, every reply</h2>
        <ol ref={wheel} className="f-wheel">
          <li className="f-arc" aria-hidden="true"><svg viewBox="0 0 2000 2000"><circle cx="1000" cy="1000" r="1000" pathLength="720" /></svg></li>
          {STEPS.map((s, i) => (
            <li key={s.name} className="f-step" style={css({ '--c': `var(${s.color})`, '--n': i })}>
              <div className="f-num"><span aria-hidden="true">0{i + 1}</span><h3 className="lp-hand">{s.name}</h3></div>
              <List lines={s.list} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
