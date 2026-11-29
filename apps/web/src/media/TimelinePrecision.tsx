import { useState } from 'react';
import { t } from '../i18n';
import {
  automationAt,
  timelineFps,
  trimTimeline,
  type Clip,
  type Timeline,
  type TrimAction,
} from './timeline-model';

const modes: Record<TrimAction, string> = {
  'ripple-in': '波纹入点',
  'ripple-out': '波纹出点',
  roll: '滚动交界',
  slip: '滑移源区间',
  slide: '滑动片段',
};
export function TimelinePrecision({
  timeline,
  index,
  position,
  seek,
  update,
  change,
}: {
  timeline: Timeline;
  index: number;
  position: number;
  seek: (time: number) => void;
  update: (patch: Partial<Clip>) => void;
  change: (next: Timeline) => void;
}) {
  const [mode, setMode] = useState<TrimAction>('ripple-out');
  const clip = timeline.clips[index]!,
    keys = clip.volumeKeys ?? [];
  const time = Math.max(
      clip.inPoint,
      Math.min(clip.outPoint, Math.round(position * 10000) / 10000),
    ),
    stored = keys.find((k) => Math.abs(k.time - time) < 0.00011);
  const [setting, setSetting] = useState<{ time: number; percent: number } | null>(null);
  const percent =
    setting?.time === time ? setting.percent : Math.round(100 * automationAt(clip, time));
  function key(gain: number) {
    const next = keys.filter((k) => k !== stored);
    next.push({ time, gain });
    update({ volumeKeys: next.sort((a, b) => a.time - b.time) });
  }
  return (
    <details className="timeline-precision">
      <summary>{t('逐帧与声音')}</summary>
      <div className="timeline-precision-row">
        <label>
          {t('修剪方式')}
          <select
            aria-label={t('修剪方式')}
            value={mode}
            onChange={(e) => setMode(e.target.value as TrimAction)}
          >
            {Object.entries(modes).map(([id, s]) => (
              <option key={id} value={id}>
                {t(s)}
              </option>
            ))}
          </select>
        </label>
        <div role="group" aria-label={t('按成片帧调整')}>
          {([-1, 1] as const).map((direction) => {
            const next = trimTimeline(timeline, index, mode, direction);
            return (
              <button
                className="text-button"
                type="button"
                key={direction}
                disabled={!next}
                onClick={() => {
                  if (next) change(next);
                }}
              >
                {t(direction < 0 ? '前移一帧' : '后移一帧')}
              </button>
            );
          })}
        </div>
        <output>{timelineFps} fps</output>
      </div>
      <div className="timeline-precision-row">
        <label>
          {t('淡化曲线')}
          <select
            aria-label={t('淡化曲线')}
            value={clip.fadeCurve ?? 'linear'}
            onChange={(e) => update({ fadeCurve: e.target.value as Clip['fadeCurve'] })}
          >
            <option value="linear">{t('线性')}</option>
            <option value="equalPower">{t('等功率')}</option>
            <option value="smooth">{t('平滑')}</option>
          </select>
        </label>
      </div>
      <div className="timeline-precision-row">
        <label>
          {t('关键帧音量')}
          <input
            aria-label={t('关键帧音量')}
            type="range"
            min={0}
            max={100}
            value={percent}
            onChange={(e) => setSetting({ time, percent: +e.target.value })}
          />
        </label>
        <output>{percent}%</output>
        <button
          type="button"
          className="text-button"
          disabled={!stored && keys.length >= 96}
          onClick={() => key(percent / 100)}
        >
          {t(stored ? '更新关键帧' : '添加音量关键帧')}
        </button>
        {stored && (
          <button
            type="button"
            className="text-button"
            onClick={() => update({ volumeKeys: keys.filter((k) => k !== stored) })}
          >
            {t('移除关键帧')}
          </button>
        )}
      </div>
      {!!keys.length && (
        <div className="timeline-key-list" aria-label={t('音量关键帧')}>
          {keys
            .filter((k) => k.time >= clip.inPoint && k.time <= clip.outPoint)
            .map((k) => (
              <button
                key={k.time}
                type="button"
                className="text-button"
                aria-pressed={k === stored}
                onClick={() => {
                  setSetting(null);
                  seek(k.time);
                }}
              >
                {k.time.toFixed(3)} s · {Math.round(k.gain * 100)}%
              </button>
            ))}
        </div>
      )}
    </details>
  );
}
