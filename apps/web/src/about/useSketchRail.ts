import { useEffect, useRef } from 'react';
import { useReducedMotion } from '../motion/usePresence';

/** One instance per tool. Wrap it in the gap beyond the mask, never under the pointer. */
export function useSketchRail(paused: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const position = useRef(0);
  useEffect(() => {
    const rail = ref.current;
    if (!rail) return;
    const cards = Array.from(rail.querySelectorAll('button'));
    if (!cards.length) return;
    let step = 0;
    let offset = position.current;
    let speed = 0;
    let frame = 0;
    let last = 0;
    let visible = false;
    let hover = rail.matches(':hover') && window.matchMedia('(hover:hover)').matches;
    let overCard = hover && cards.some((card) => card.matches(':hover'));
    let focus = false;
    let blockClick = false;
    let restUntil = 0;
    let drag: { id: number; start: number; offset: number; moved: boolean } | undefined;

    function place() {
      const length = step * cards.length;
      if (!length) return;
      offset = ((offset % length) + length) % length;
      cards.forEach((card, i) => {
        const x = ((i * step - offset + step + length) % length) - step;
        card.style.transform = 'translate3d(' + x + 'px,0,0)';
      });
    }

    const wake = () => {
      if (!frame && !paused && visible && !reduced && !document.hidden)
        frame = requestAnimationFrame(tick);
    };
    function tick(now: number) {
      frame = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible || document.hidden || focus || drag) return;
      const target = now < restUntil || overCard ? 0 : hover ? 9 : 34;
      speed += (target - speed) * (1 - Math.exp(-dt / (target < speed ? 0.115 : 0.32)));
      if (speed < 0.18 && target === 0) {
        speed = 0;
        if (now >= restUntil || overCard) return;
      }
      offset += speed * dt;
      place();
      wake();
    }
    const measure = () => {
      const next = cards[0]!.offsetWidth;
      offset = step ? (offset / step) * next : 0;
      step = next;
      place();
    };
    const resize = new ResizeObserver(measure);
    measure();
    resize.observe(cards[0]!);
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      wake();
    });
    observer.observe(rail);
    const onOver = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      hover = true;
      overCard = !!(event.target as Element).closest('button');
      wake();
    };
    const onLeave = () => {
      hover = overCard = false;
      if (!drag?.moved) drag = undefined;
      wake();
    };
    const start = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      blockClick = false;
      speed = 0;
      drag = { id: event.pointerId, start: event.clientX, offset, moved: false };
    };
    const move = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.start;
      if (!drag.moved) {
        if (Math.abs(dx) < 6) return;
        drag.moved = blockClick = true;
        rail!.setPointerCapture(drag.id);
        rail!.dataset.sketchDragging = '';
      }
      offset = drag.offset - dx;
      place();
    };
    const end = (event: PointerEvent) => {
      // Touch implicitly captures the original button. Transferring that capture to
      // the rail sends a bubbling lostpointercapture from the button first.
      if (event.type === 'lostpointercapture' && event.target !== rail) return;
      if (event.pointerId !== drag?.id) return;
      drag = undefined;
      delete rail!.dataset.sketchDragging;
      restUntil = performance.now() + 850;
      wake();
    };
    const click = (event: MouseEvent) => {
      if (blockClick && event.detail) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) >= Math.abs(event.deltaX)) return;
      event.preventDefault();
      offset += event.deltaX;
      restUntil = performance.now() + 850;
      place();
      wake();
    };
    const onFocus = (event: FocusEvent) => {
      const card = event.target as HTMLButtonElement;
      focus = card.matches(':focus-visible');
      if (!focus) return;
      const index = cards.indexOf(card);
      if (index < 0) return;
      const bounds = rail!.getBoundingClientRect();
      const left = card.getBoundingClientRect().left - bounds.left;
      if (left >= step / 2 && left <= bounds.width - 1.5 * step) return;
      offset = step * (index + 0.5) - rail!.clientWidth / 2;
      place();
    };
    const blur = () => {
      focus = false;
      wake();
    };
    const keys = (event: KeyboardEvent) => {
      const i = cards.indexOf(event.target as HTMLButtonElement);
      const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: cards.length - 1 };
      if (!Object.hasOwn(next, event.key)) return;
      event.preventDefault();
      cards[(next[event.key as keyof typeof next] + cards.length) % cards.length]!.focus({
        preventScroll: true,
      });
    };
    const controller = new AbortController();
    const { signal } = controller;
    rail.addEventListener('pointerover', onOver, { signal });
    rail.addEventListener('pointerleave', onLeave, { signal });
    rail.addEventListener('pointerdown', start, { signal });
    rail.addEventListener('pointermove', move, { signal });
    rail.addEventListener('pointerup', end, { signal });
    rail.addEventListener('pointercancel', end, { signal });
    rail.addEventListener('lostpointercapture', end, { signal });
    rail.addEventListener('click', click, { capture: true, signal });
    rail.addEventListener('wheel', wheel, { passive: false, signal });
    rail.addEventListener('keydown', keys, { signal });
    rail.addEventListener('focusin', onFocus, { signal });
    rail.addEventListener('focusout', blur, { signal });
    document.addEventListener('visibilitychange', wake, { signal });
    return () => {
      position.current = offset;
      controller.abort();
      resize.disconnect();
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [reduced, paused]);
  return ref;
}
