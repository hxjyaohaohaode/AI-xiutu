import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft, CaretRight, CornersOut, Cursor, Timer } from '@phosphor-icons/react';
import {
  canvasFrame,
  type CanvasFormat,
  type PresentationDoc,
  type PresentationSlide,
} from '@ai-xiutu/contracts';
import { t } from '../i18n';
import { Modal } from '../components/Ui';
import { SlideContent, slidePosition } from './PresentationEditor';
import { cueSchedule, transitionMs } from './slide-motion';

function clock(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function MotionCanvas({
  slide,
  canvas,
  step,
  animatePage = false,
}: {
  slide: PresentationSlide;
  canvas?: CanvasFormat;
  step?: number;
  animatePage?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const sequence = useMemo(() => cueSchedule(slide.cues ?? []), [slide.cues]);
  useLayoutEffect(() => {
    if (step === undefined || !ref.current) return;
    const animations: Animation[] = [];
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const item of Array.from(
      ref.current.querySelectorAll<HTMLElement>('[data-play-object]'),
    )) {
      const cues = sequence.filter((entry) => entry.cue.elementId === item.dataset.playObject);
      let visible = cues[0]?.cue.phase !== 'enter';
      for (const entry of cues) if (entry.step < step) visible = entry.cue.phase === 'enter';
      item.style.opacity = visible ? '1' : '0';
      for (const { cue, step: group, at } of cues) {
        if (group !== step) continue;
        const effect = cue.phase === 'enter' ? [0, 1] : [1, 0];
        const instant = reduce || cue.effect === 'appear';
        animations.push(
          item.animate(
            (instant ? [effect[1], effect[1]] : effect).map((opacity) => ({ opacity })),
            {
              duration: instant ? 1 : cue.durationMs,
              delay: at,
              fill: 'forwards',
              easing: 'linear',
            },
          ),
        );
      }
    }
    return () => animations.forEach((animation) => animation.cancel());
  }, [sequence, step]);
  return (
    <div
      ref={ref}
      className="slide-canvas motion-canvas"
      data-transition={animatePage ? slide.transition : undefined}
      style={{
        backgroundColor: slide.background,
        aspectRatio: canvasFrame(canvas).ratio,
        animationDuration: transitionMs[slide.transitionSpeed ?? 'med'] + 'ms',
      }}
    >
      {slide.elements.map((item) => (
        <div
          className="slide-object"
          key={item.id}
          data-play-object={item.id}
          style={slidePosition(item)}
        >
          <SlideContent element={item} />
        </div>
      ))}
    </div>
  );
}

/** Both an author rehearsal and a public presentation play the same ordered cues. */
export function SlideShow({
  deck,
  initialId,
  author = false,
  onTimings,
  close,
}: {
  deck: PresentationDoc;
  initialId?: string;
  author?: boolean;
  onTimings?: (times: Map<string, number>) => boolean;
  close?: () => void;
}) {
  const slides = useMemo(() => deck.slides.filter((s) => !s.hidden), [deck.slides]);
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      slides.findIndex((s) => s.id === initialId),
    ),
  );
  const page = Math.min(index, slides.length - 1),
    slide = slides[page]!;
  const [step, setStep] = useState(0);
  const [speaker, setSpeaker] = useState(false),
    [rehearsing, setRehearsing] = useState(false);
  const [laser, setLaser] = useState(false),
    [full, setFull] = useState(false),
    [error, setError] = useState('');
  const stage = useRef<HTMLDivElement>(null),
    pointer = useRef<HTMLSpanElement>(null);
  const started = useRef(performance.now()),
    pageStarted = useRef(started.current);
  const recorded = useRef(new Map<string, number>()),
    [elapsed, setElapsed] = useState(0);
  const steps = useMemo(() => cueSchedule(slide.cues ?? []).at(-1)?.step ?? 0, [slide.cues]);
  const record = useCallback(() => {
    if (rehearsing)
      recorded.current.set(
        slide.id,
        Math.min(3600000, Math.max(100, Math.round(performance.now() - pageStarted.current))),
      );
  }, [rehearsing, slide.id]);
  const go = useCallback(
    (next: number) => {
      if (next < 0 || next >= slides.length) return;
      if (next !== page) {
        record();
        pageStarted.current = performance.now();
      }
      setIndex(next);
      setStep(0);
    },
    [page, record, slides.length],
  );
  const next = useCallback(() => {
    if (step < steps) setStep(step + 1);
    else if (page + 1 < slides.length) go(page + 1);
  }, [step, steps, page, slides.length, go]);
  const prev = useCallback(() => {
    if (step > 0) setStep(step - 1);
    else if (page) go(page - 1);
  }, [step, page, go]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof HTMLElement &&
          (e.target.closest('input,textarea,select,[contenteditable=true]') ||
            (e.key === ' ' && e.target.closest('button'))))
      )
        return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) next();
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) prev();
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(slides.length - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [next, prev, go, slides.length]);
  useEffect(() => {
    if (rehearsing || !slide.advanceMs || step < steps || page + 1 === slides.length) return;
    const end = Math.max(
      0,
      ...cueSchedule(slide.cues ?? [])
        .filter((entry) => entry.step === step)
        .map((entry) => entry.at + entry.cue.durationMs),
    );
    const timer = window.setTimeout(() => go(page + 1), Math.max(end, slide.advanceMs));
    return () => window.clearTimeout(timer);
  }, [slide, rehearsing, page, slides.length, step, steps, go]);
  useEffect(() => {
    if (!speaker && !rehearsing) return;
    const tick = () => setElapsed(performance.now() - started.current);
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [speaker, rehearsing]);
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  async function fullscreen() {
    try {
      if (document.fullscreenElement === stage.current) await document.exitFullscreen();
      else if (stage.current?.requestFullscreen) await stage.current.requestFullscreen();
      else setError(t('当前浏览器不支持全屏'));
    } catch {
      setError(t('无法进入全屏'));
    }
  }
  function rehearse() {
    if (rehearsing) {
      record();
      if (onTimings?.(recorded.current)) setRehearsing(false);
      else setError(t('排练计时未保存'));
    } else {
      recorded.current = new Map();
      pageStarted.current = started.current = performance.now();
      setRehearsing(true);
    }
  }
  const [overview, setOverview] = useState(false);
  const content = (
    <div className="slide-show">
      <div className={'show-layout' + (speaker ? ' show-speaker' : '')}>
        <div
          ref={stage}
          className="show-stage"
          style={{ '--show-ratio': canvasFrame(deck.canvas).ratio } as React.CSSProperties}
          data-laser={laser}
          onClick={next}
          onPointerMove={(e) => {
            if (laser && pointer.current) {
              const box = e.currentTarget.getBoundingClientRect();
              Object.assign(pointer.current.style, {
                left: e.clientX - box.left + 'px',
                top: e.clientY - box.top + 'px',
                visibility: 'visible',
              });
            }
          }}
          onPointerLeave={() => {
            if (pointer.current) pointer.current.style.visibility = 'hidden';
          }}
        >
          <MotionCanvas key={slide.id} slide={slide} canvas={deck.canvas} step={step} animatePage />
          {laser && <span className="show-pointer" ref={pointer} aria-hidden />}
        </div>
        {author && speaker && (
          <aside className="show-notes">
            <time aria-label={t('已用时间')}>{clock(elapsed)}</time>
            {slides[page + 1] && (
              <>
                <h3>{t('下一页')}</h3>
                <MotionCanvas slide={slides[page + 1]!} canvas={deck.canvas} />
              </>
            )}
            <h3>{t('演讲者备注')}</h3>
            <p>{slide.notes || '—'}</p>
          </aside>
        )}
      </div>
      <div className="show-controls">
        <button
          type="button"
          className="icon-button"
          aria-label={t('上一步')}
          disabled={!page && !step}
          onClick={prev}
        >
          <CaretLeft size={18} />
        </button>
        <select
          aria-label={t('跳到幻灯片')}
          value={page}
          onChange={(e) => go(Number(e.target.value))}
        >
          {slides.map((s, i) => (
            <option key={s.id} value={i}>
              {i + 1} / {slides.length} · {s.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="icon-button"
          aria-label={t('下一步')}
          disabled={page + 1 === slides.length && step === steps}
          onClick={next}
        >
          <CaretRight size={18} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('激光笔')}
          aria-pressed={laser}
          onClick={() => setLaser(!laser)}
        >
          <Cursor size={18} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t(full ? '退出全屏' : '全屏演示')}
          onClick={() => void fullscreen()}
        >
          <CornersOut size={18} />
        </button>
        <button
          type="button"
          className="text-button"
          aria-expanded={overview}
          onClick={() => setOverview(!overview)}
        >
          {t('幻灯片列表')}
        </button>
        {author && (
          <button
            type="button"
            className="text-button"
            aria-pressed={speaker}
            onClick={() => setSpeaker(!speaker)}
          >
            {t('演示者视图')}
          </button>
        )}
        {onTimings && (
          <button
            type="button"
            className="text-button"
            aria-pressed={rehearsing}
            onClick={rehearse}
          >
            <Timer size={16} />
            {t(rehearsing ? '保存排练计时' : '排练计时')}
          </button>
        )}
        {rehearsing && <output>{clock(elapsed)}</output>}
      </div>
      {overview && (
        <nav className="sv-rail" aria-label={t('幻灯片列表')}>
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={i + 1 + ' · ' + s.name}
              aria-current={i === page ? 'page' : undefined}
              onClick={() => {
                go(i);
                setOverview(false);
              }}
            >
              <span className="sv-index">{i + 1}</span>
              <MotionCanvas slide={s} canvas={deck.canvas} />
            </button>
          ))}
        </nav>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  return close ? (
    <Modal title={t('放映')} profile="media" className="studio-dialog show-dialog" onClose={close}>
      {content}
    </Modal>
  ) : (
    content
  );
}
