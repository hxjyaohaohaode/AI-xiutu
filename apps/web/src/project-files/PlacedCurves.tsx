import { useState } from 'react';
import { type PlacedPhotoEdit } from '@ai-xiutu/contracts';
import { type CurveChannel, type CurvePoint } from '@ai-xiutu/editor';
import { PrecisionRange } from '../editor/PrecisionRange';
import { t } from '../i18n';
const channels = { rgb: 'RGB', red: 'R', green: 'G', blue: 'B' } as const;
const colors = { rgb: 'currentColor', red: '#b13a41', green: '#237455', blue: '#385fba' };
const identity: CurvePoint[] = [
  [0, 0],
  [1, 1],
];
export function PlacedCurves({
  curves,
  onChange,
}: {
  curves: PlacedPhotoEdit['curves'];
  onChange: (c: PlacedPhotoEdit['curves']) => void;
}) {
  const [channel, setChannel] = useState<CurveChannel>('rgb'),
    [selected, setSelected] = useState(0);
  const points = curves?.[channel] ?? identity,
    idx = Math.min(points.length - 1, selected),
    point = points[idx]!;
  const min = idx === 0 ? 0 : Math.floor(points[idx - 1]![0] * 255) + 1,
    max = idx === points.length - 1 ? 255 : Math.ceil(points[idx + 1]![0] * 255) - 1;
  function move(x: number, y: number) {
    const next = points.map((p, i): CurvePoint => (i === idx ? [x, y] : p));
    onChange({ ...curves, [channel]: next });
  }
  function add() {
    let gap = -1,
      at = 0;
    for (let i = 1; i < points.length; i++) {
      const span = points[i]![0] - points[i - 1]![0];
      if (span > gap) {
        at = i;
        gap = span;
      }
    }
    const left = points[at - 1]!,
      right = points[at]!,
      x = Math.round((left[0] + right[0]) * 127.5) / 255;
    if (x <= left[0] || x >= right[0]) return;
    const y = left[1] + ((right[1] - left[1]) * (x - left[0])) / (right[0] - left[0]);
    const next = [...points];
    next.splice(at, 0, [x, y]);
    onChange({ ...curves, [channel]: next });
    setSelected(at);
  }
  return (
    <div className="form-stack">
      <div className="inline-actions">
        {(Object.keys(channels) as CurveChannel[]).map((k) => (
          <button
            key={k}
            type="button"
            className="text-button"
            aria-pressed={channel === k}
            onClick={() => {
              setChannel(k);
              setSelected(0);
            }}
          >
            {channels[k]}
          </button>
        ))}
      </div>
      <svg
        viewBox="-6 -6 267 267"
        className="placed-curve-plot"
        aria-label={t('色调曲线')}
        style={{ color: colors[channel] }}
      >
        <path d="M0 255L255 0" stroke="currentColor" strokeOpacity=".25" fill="none" />
        <polyline
          points={points.map(([x, y]) => x * 255 + ',' + (1 - y) * 255).join(' ')}
          stroke="currentColor"
          strokeWidth="2.5"
          fill="none"
        />
        {points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x * 255}
            cy={(1 - y) * 255}
            r={i === idx ? 5 : 3}
            fill="currentColor"
            onClick={() => setSelected(i)}
          />
        ))}
      </svg>
      <select
        aria-label={t('曲线控制点')}
        value={idx}
        onChange={(e) => setSelected(Number(e.target.value))}
      >
        {points.map(([x, y], i) => (
          <option key={i} value={i}>
            {i + 1} · {Math.round(x * 255)} → {Math.round(y * 255)}
          </option>
        ))}
      </select>
      {idx > 0 && idx < points.length - 1 && (
        <PrecisionRange
          label={t('输入色阶')}
          value={Math.round(point[0] * 255)}
          min={min}
          max={max}
          step={1}
          onChange={(v) => move(v / 255, point[1])}
        />
      )}
      <PrecisionRange
        label={t('输出色阶')}
        value={Math.round(point[1] * 255)}
        min={0}
        max={255}
        step={1}
        onChange={(v) => move(point[0], v / 255)}
      />
      <div className="inline-actions">
        <button type="button" className="text-button" disabled={points.length >= 16} onClick={add}>
          {t('添加控制点')}
        </button>
        <button
          type="button"
          className="text-button"
          disabled={!idx || idx === points.length - 1}
          onClick={() => {
            onChange({ ...curves, [channel]: points.filter((_, i) => i !== idx) });
            setSelected(idx - 1);
          }}
        >
          {t('删除控制点')}
        </button>
      </div>
    </div>
  );
}
