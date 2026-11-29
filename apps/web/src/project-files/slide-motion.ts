import type { PresentationSlide, SlideCue, SlideElement } from '@ai-xiutu/contracts';

export function cueSchedule(cues: readonly SlideCue[]) {
  let step = 0,
    base = 0,
    end = 0;
  return cues.map((cue) => {
    if (cue.start === 'click') {
      step++;
      base = 0;
      end = 0;
    }
    if (cue.start === 'after') base = end;
    const at = base + cue.delayMs;
    end = Math.max(end, at + cue.durationMs);
    return { cue, step, base, at };
  });
}

export function copySlide(page: PresentationSlide, name: string): PresentationSlide {
  const ids = new Map(page.elements.map((item) => [item.id, crypto.randomUUID()]));
  return {
    ...page,
    id: crypto.randomUUID(),
    name,
    elements: page.elements.map((item) => ({ ...item, id: ids.get(item.id)! })),
    cues: page.cues?.map((cue) => ({ ...cue, elementId: ids.get(cue.elementId)! })),
  };
}

export function copySlideObject(page: PresentationSlide, item: SlideElement) {
  const id = crypto.randomUUID();
  return {
    item: { ...item, id },
    cues: (page.cues ?? [])
      .filter((cue) => cue.elementId === item.id)
      .map((cue) => ({ ...cue, elementId: id })),
  };
}

export const transitionMs = { fast: 500, med: 750, slow: 1000 } as const;
