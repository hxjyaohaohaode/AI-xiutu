import { useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, Trash } from '@phosphor-icons/react';
import type { PresentationSlide, SlideCue, SlideElement } from '@ai-xiutu/contracts';
import { Modal } from '../components/Ui';
import { t } from '../i18n';

export function objectLabel(item: SlideElement) {
  if (item.kind === 'text') return item.text.trim().slice(0, 70) || t('文字');
  if (item.kind === 'image') return item.alt || t('图片');
  if (item.kind === 'chart') return item.chart.title;
  return t(item.shape === 'ellipse' ? '椭圆' : '矩形');
}

export function SlideMotionPanel({
  slide,
  selected,
  update,
  close,
}: {
  slide: PresentationSlide;
  selected?: string;
  update: (slide: PresentationSlide) => boolean;
  close: () => void;
}) {
  const cues = slide.cues ?? [];
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState(selected ?? slide.elements[0]?.id ?? '');
  const active = cues[index];
  function save(next: SlideCue[], selection: number) {
    if (update({ ...slide, cues: next.length ? next : undefined }))
      setIndex(Math.max(0, selection));
  }
  function patch(part: Partial<SlideCue>) {
    save(
      cues.map((cue, i) => (i === index ? { ...cue, ...part } : cue)),
      index,
    );
  }
  function move(offset: number) {
    const next = [...cues],
      destination = index + offset;
    if (!active || !next[destination]) return;
    [next[index], next[destination]] = [next[destination]!, active];
    save(next, destination);
  }
  const names = new Map(slide.elements.map((item) => [item.id, objectLabel(item)]));
  return (
    <Modal title={t('动画窗格')} profile="detail" className="studio-dialog slide-motion-dialog" onClose={close}>
      <div className="motion-target">
        <label>
          {t('目标对象')}
          <select
            aria-label={t('目标对象')}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            {slide.elements.map((item, i) => (
              <option key={item.id} value={item.id}>
                {i + 1} · {names.get(item.id)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="text-button"
          disabled={!target || cues.length >= 128}
          onClick={() =>
            save(
              [
                ...cues,
                {
                  elementId: target,
                  effect: 'fade',
                  phase: 'enter',
                  start: 'click',
                  durationMs: 500,
                  delayMs: 0,
                },
              ],
              cues.length,
            )
          }
        >
          <Plus size={16} />
          {t('添加动画')}
        </button>
        {active && (
          <button
            type="button"
            className="text-button"
            disabled={!target || target === active.elementId || cues.length >= 128}
            onClick={() =>
              save(
                [
                  ...cues.slice(0, index + 1),
                  { ...active, elementId: target },
                  ...cues.slice(index + 1),
                ],
                index + 1,
              )
            }
          >
            <Copy size={16} />
            {t('复制效果到对象')}
          </button>
        )}
      </div>
      {cues.length > 0 && (
        <ol className="motion-sequence" aria-label={t('动画顺序')}>
          {cues.map((cue, i) => (
            <li key={i}>
              <button type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>
                <span>{i + 1}</span>
                <strong>{names.get(cue.elementId)}</strong>
                <small>{t(cue.phase === 'enter' ? '进入' : '退出')}</small>
              </button>
            </li>
          ))}
        </ol>
      )}
      {active && (
        <div className="motion-settings">
          <label>
            {t('效果')}
            <select
              aria-label={t('效果')}
              value={active.effect}
              onChange={(e) => {
                const effect = e.target.value as SlideCue['effect'];
                patch({
                  effect,
                  durationMs: effect === 'appear' ? 1 : Math.max(100, active.durationMs),
                });
              }}
            >
              <option value="fade">{t('淡化')}</option>
              <option value="appear">{t('立即显隐')}</option>
            </select>
          </label>
          <label>
            {t('方向')}
            <select
              aria-label={t('方向')}
              value={active.phase}
              onChange={(e) => patch({ phase: e.target.value as SlideCue['phase'] })}
            >
              <option value="enter">{t('进入')}</option>
              <option value="exit">{t('退出')}</option>
            </select>
          </label>
          <label>
            {t('开始条件')}
            <select
              aria-label={t('开始条件')}
              value={active.start}
              onChange={(e) => patch({ start: e.target.value as SlideCue['start'] })}
            >
              <option value="click">{t('单击时')}</option>
              <option value="with">{t('与上一项同时')}</option>
              <option value="after">{t('上一项之后')}</option>
            </select>
          </label>
          {active.effect === 'fade' && (
            <TimeField
              key={'duration' + index + ':' + active.durationMs}
              label="持续秒数"
              value={active.durationMs}
              min={1}
              max={60000}
              onApply={(durationMs) => patch({ durationMs })}
            />
          )}
          <TimeField
            key={'delay' + index + ':' + active.delayMs}
            label="延迟秒数"
            value={active.delayMs}
            min={0}
            max={60000}
            onApply={(delayMs) => patch({ delayMs })}
          />
          <div className="motion-actions">
            <button
              type="button"
              className="icon-button"
              aria-label={t('提前动画')}
              disabled={!index}
              onClick={() => move(-1)}
            >
              <ArrowUp size={18} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t('延后动画')}
              disabled={index === cues.length - 1}
              onClick={() => move(1)}
            >
              <ArrowDown size={18} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t('移除动画')}
              onClick={() =>
                save(
                  cues.filter((_, i) => i !== index),
                  Math.min(index, cues.length - 2),
                )
              }
            >
              <Trash size={18} />
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function TimeField({
  label,
  value,
  min,
  max,
  onApply,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onApply: (ms: number) => void;
}) {
  return (
    <label>
      {t(label)}
      <input
        type="number"
        min={min / 1000}
        max={max / 1000}
        step="any"
        defaultValue={value / 1000}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => {
          const ms = Math.round(e.currentTarget.valueAsNumber * 1000);
          if (Number.isFinite(ms) && ms >= min && ms <= max && ms !== value) onApply(ms);
          else e.currentTarget.value = String(value / 1000);
        }}
      />
    </label>
  );
}
