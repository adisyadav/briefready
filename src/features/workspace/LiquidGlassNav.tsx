'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from 'react';
import {
  computeLiquidFrame,
  createRestingLiquidState,
  redirectLiquidAnimation,
  type LiquidAnimationState,
  type PillShape,
  type TabRect,
} from './liquidNavMath';

export interface LiquidNavItem<T extends string = string> {
  id: T;
  label: string;
  disabled?: boolean;
}

interface LiquidGlassNavProps<T extends string> {
  items: readonly LiquidNavItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel?: string;
  /** When true, omits the standalone outer max-width row wrapper so a parent row can place artwork beside it. */
  embedded?: boolean;
}

/** Extra canvas padding around the rail so 4.5px Gaussian blur never clips. */
const SVG_PAD = 14;
/** Vertical inset between the frosted glass rail border and the liquid pill. */
const RAIL_INSET_Y = 4;
/** Electric lime primary selection colour from BriefReady's Bauhaus palette. */
const LIQUID_FILL = '#C4F042';

function setRectAttrs(el: SVGRectElement | null, pill: PillShape) {
  if (!el) return;
  el.setAttribute('x', pill.x.toFixed(2));
  el.setAttribute('y', pill.y.toFixed(2));
  el.setAttribute('width', pill.width.toFixed(2));
  el.setAttribute('height', pill.height.toFixed(2));
  el.setAttribute('rx', pill.rx.toFixed(2));
  el.setAttribute('ry', pill.rx.toFixed(2));
}

export function LiquidGlassNav<T extends string>({
  items,
  activeId,
  onSelect,
  ariaLabel = 'Project workspace sections',
  embedded = false,
}: LiquidGlassNavProps<T>) {
  const rawId = useId();
  const filterId = `br-goo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const scrollRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});

  const svgRef = useRef<SVGSVGElement>(null);
  const filterRef = useRef<SVGFilterElement>(null);
  const trailRectRef = useRef<SVGRectElement>(null);
  const leadRectRef = useRef<SVGRectElement>(null);
  const bridgePathRef = useRef<SVGPathElement>(null);

  const animRef = useRef<LiquidAnimationState | null>(null);
  const rafRef = useRef<number | null>(null);
  const pillHeightRef = useRef<number>(38);
  const activeIdRef = useRef<T>(activeId);

  const markLiquidReady = useCallback(() => {
    if (railRef.current) {
      railRef.current.dataset.liquidReady = 'true';
    }
    if (svgRef.current) {
      svgRef.current.style.opacity = '1';
    }
  }, []);

  const measureTab = useCallback((id: T): TabRect | null => {
    const btn = buttonRefs.current[id];
    if (!btn) return null;
    return {
      x: btn.offsetLeft,
      width: btn.offsetWidth,
    };
  }, []);

  const syncCanvasMetrics = useCallback(() => {
    const rail = railRef.current;
    const svg = svgRef.current;
    if (!rail || !svg) return;

    const w = rail.scrollWidth;
    const h = rail.offsetHeight;
    if (w <= 0 || h <= 0) return;

    const svgW = w + SVG_PAD * 2;
    const svgH = h + SVG_PAD * 2;

    svg.setAttribute('width', String(svgW));
    svg.setAttribute('height', String(svgH));
    svg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

    if (filterRef.current) {
      filterRef.current.setAttribute('x', '0');
      filterRef.current.setAttribute('y', '0');
      filterRef.current.setAttribute('width', String(svgW));
      filterRef.current.setAttribute('height', String(svgH));
    }

    pillHeightRef.current = Math.max(28, h - RAIL_INSET_Y * 2);
  }, []);

  const paintFrame = useCallback((state: LiquidAnimationState, now: number) => {
    const frame = computeLiquidFrame(
      state,
      now,
      pillHeightRef.current,
      SVG_PAD,
      SVG_PAD + RAIL_INSET_Y
    );
    setRectAttrs(trailRectRef.current, frame.trailPill);
    setRectAttrs(leadRectRef.current, frame.leadPill);
    if (bridgePathRef.current) {
      bridgePathRef.current.setAttribute('d', frame.bridgePath);
    }
    return frame.done;
  }, []);

  const cancelLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const snapToActive = useCallback(
    (id: T) => {
      cancelLoop();
      syncCanvasMetrics();
      const rect = measureTab(id);
      if (!rect) return;
      const resting = createRestingLiquidState(rect);
      animRef.current = resting;
      paintFrame(resting, performance.now());
    },
    [cancelLoop, measureTab, paintFrame, syncCanvasMetrics]
  );

  const updateScrollFade = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    el.toggleAttribute('data-fade-left', maxScroll > 2 && el.scrollLeft > 2);
    el.toggleAttribute(
      'data-fade-right',
      maxScroll > 2 && el.scrollLeft < maxScroll - 2
    );
  }, []);

  const scrollActiveTabIntoView = useCallback(
    (id: T, behavior: ScrollBehavior) => {
      const container = scrollRef.current;
      const btn = buttonRefs.current[id];
      if (!container || !btn) return;
      const maxScroll = container.scrollWidth - container.clientWidth;
      if (maxScroll <= 2) {
        updateScrollFade();
        return;
      }

      // Leave space clear of the 36px edge fade on narrow viewports.
      const fadePad = 36;
      const containerRect = container.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const btnLeft = btnRect.left - containerRect.left + container.scrollLeft;
      const btnRight = btnLeft + btnRect.width;

      let targetLeft: number | null = null;
      if (btnLeft < container.scrollLeft + fadePad) {
        targetLeft = Math.max(0, btnLeft - fadePad);
      } else if (
        btnRight >
        container.scrollLeft + container.clientWidth - fadePad
      ) {
        targetLeft = Math.min(
          maxScroll,
          btnRight - container.clientWidth + fadePad
        );
      }

      if (targetLeft !== null) {
        container.scrollTo({ left: targetLeft, behavior });
      }
      updateScrollFade();
    },
    [updateScrollFade]
  );

  // Initial synchronous layout measurement + animated liquid transitions on activeId change.
  useLayoutEffect(() => {
    const prevId = activeIdRef.current;
    activeIdRef.current = activeId;

    syncCanvasMetrics();
    const targetRect = measureTab(activeId);
    if (!targetRect) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!animRef.current || prevId === activeId || reducedMotion) {
      snapToActive(activeId);
      markLiquidReady();
      scrollActiveTabIntoView(activeId, 'auto');
      return;
    }

    const now = performance.now();
    const nextState = redirectLiquidAnimation(animRef.current, targetRect, now);
    animRef.current = nextState;
    markLiquidReady();

    cancelLoop();

    const tick = (frameNow: number) => {
      const current = animRef.current;
      if (!current) {
        rafRef.current = null;
        return;
      }
      const done = paintFrame(current, frameNow);
      if (done) {
        rafRef.current = null;
      } else {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    // Paint the initial frame immediately so there is zero 1-frame delay.
    paintFrame(nextState, now);
    rafRef.current = requestAnimationFrame(tick);

    // Keep the newly selected tab comfortably visible on narrow mobile viewports.
    scrollActiveTabIntoView(activeId, reducedMotion ? 'auto' : 'smooth');
  }, [
    activeId,
    cancelLoop,
    markLiquidReady,
    measureTab,
    paintFrame,
    scrollActiveTabIntoView,
    snapToActive,
    syncCanvasMetrics,
  ]);

  // Keep SVG indicator and scroll fade cues aligned across resizes and webfont swaps.
  useEffect(() => {
    const rail = railRef.current;
    const scroller = scrollRef.current;
    if (!rail) return;

    const handleRelayout = () => {
      if (rafRef.current !== null && animRef.current) {
        // Update in-flight target if viewport resized mid-transition.
        syncCanvasMetrics();
        const latest = measureTab(activeIdRef.current);
        if (latest) {
          animRef.current.lead.to = latest;
          animRef.current.trail.to = latest;
        }
      } else {
        snapToActive(activeIdRef.current);
      }
      scrollActiveTabIntoView(activeIdRef.current, 'auto');
      updateScrollFade();
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleRelayout);
      ro.observe(rail);
      if (scroller) ro.observe(scroller);
    }
    scroller?.addEventListener('scroll', updateScrollFade, { passive: true });
    window.addEventListener('resize', handleRelayout);

    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) handleRelayout();
    });

    updateScrollFade();

    return () => {
      cancelled = true;
      ro?.disconnect();
      scroller?.removeEventListener('scroll', updateScrollFade);
      window.removeEventListener('resize', handleRelayout);
      cancelLoop();
    };
  }, [
    cancelLoop,
    measureTab,
    scrollActiveTabIntoView,
    snapToActive,
    syncCanvasMetrics,
    updateScrollFade,
  ]);

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    if (
      e.key !== 'ArrowRight' &&
      e.key !== 'ArrowLeft' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }

    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);

    if (enabledIndices.length <= 1) return;

    e.preventDefault();
    const pos = enabledIndices.indexOf(currentIndex);
    let nextIdx = currentIndex;

    if (e.key === 'ArrowRight') {
      nextIdx = enabledIndices[(pos + 1) % enabledIndices.length]!;
    } else if (e.key === 'ArrowLeft') {
      nextIdx =
        enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]!;
    } else if (e.key === 'Home') {
      nextIdx = enabledIndices[0]!;
    } else if (e.key === 'End') {
      nextIdx = enabledIndices[enabledIndices.length - 1]!;
    }

    const targetItem = items[nextIdx];
    if (targetItem) {
      buttonRefs.current[targetItem.id]?.focus();
      onSelect(targetItem.id);
    }
  }

  return (
    <div
      ref={scrollRef}
      className={
        embedded
          ? 'br-liquid-nav-scroll min-w-0 flex-1 overflow-x-auto'
          : 'br-liquid-nav-scroll mx-auto max-w-[86rem] overflow-x-auto border-t border-[#ECE9E0] px-4 py-2 sm:px-6'
      }
    >
      <nav
        aria-label={ariaLabel}
        className={
          embedded
            ? 'flex min-w-max items-center lg:w-full lg:min-w-0'
            : 'inline-flex min-w-max items-center'
        }
      >
        <div
          ref={railRef}
          className={
            embedded
              ? 'br-liquid-glass br-liquid-glass--embedded'
              : 'br-liquid-glass'
          }
        >
          {/* Gooey SVG liquid layer rendered strictly behind tab labels */}
          <svg
            ref={svgRef}
            aria-hidden="true"
            className="br-liquid-svg"
            style={{
              left: -SVG_PAD,
              top: -SVG_PAD,
              opacity: 0,
            }}
          >
            <defs>
              <filter
                ref={filterRef}
                id={filterId}
                filterUnits="userSpaceOnUse"
                colorInterpolationFilters="sRGB"
              >
                <feGaussianBlur
                  in="SourceGraphic"
                  stdDeviation="4.5"
                  result="blur"
                />
                <feColorMatrix
                  in="blur"
                  mode="matrix"
                  values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8.5"
                  result="goo"
                />
              </filter>
            </defs>
            <g filter={`url(#${filterId})`}>
              <rect ref={trailRectRef} fill={LIQUID_FILL} />
              <rect ref={leadRectRef} fill={LIQUID_FILL} />
              <path ref={bridgePathRef} fill={LIQUID_FILL} />
            </g>
          </svg>

          {items.map((item, idx) => {
            const active = activeId === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  buttonRefs.current[item.id] = el;
                }}
                type="button"
                disabled={item.disabled}
                aria-current={active ? 'page' : undefined}
                data-active={active}
                onClick={() => {
                  if (!item.disabled) onSelect(item.id);
                }}
                onKeyDown={(e) => handleKeyDown(e, idx)}
                className="br-liquid-tab"
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
