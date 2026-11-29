import { useContext, useEffect, useMemo, useState } from 'react';
import { applyColorMatch, colorSignature, matchColor, type ColorMatch } from '@ai-xiutu/editor';
import type { PresentationDoc, SlideElement } from '@ai-xiutu/contracts';
import { Modal } from '../components/Ui';
import { errorMessage } from '../lib/api';
import { t } from '../i18n';
import { OfficeAssetUrl } from './office-asset-url';
import { loadOfficePicture } from './office-images';
import { renderPlacedPhoto } from './placed-photo';
import { PlacedPhoto } from './PlacedPhoto';
import './photo-match.css';

type Picture = Extract<SlideElement, { kind: 'image' }>;
export function photoPlacements(deck: PresentationDoc) {
  return deck.slides.flatMap((page, i) =>
    page.elements.flatMap((p, j) =>
      p.kind === 'image'
        ? [
            {
              key: page.id + '/' + p.id,
              picture: p,
              hidden: !!page.hidden,
              label: (page.name || String(i + 1)) + ' · ' + (p.alt || t('图片') + ' ' + (j + 1)),
            },
          ]
        : [],
    ),
  );
}
type Placement = ReturnType<typeof photoPlacements>[number];
type Sample = {
  pixels: ImageData;
  base: ReturnType<typeof colorSignature>;
  current: ReturnType<typeof colorSignature>;
  thumbnail: string;
};
type GradePatch = Partial<Omit<ColorMatch, 'version'>>;

export function PhotoMatchDialog({
  items,
  initial,
  close,
  apply,
}: {
  items: Placement[];
  initial: string;
  close: () => void;
  apply: (changes: Map<string, ColorMatch>) => boolean;
}) {
  const resolver = useContext(OfficeAssetUrl);
  const [reference, setReference] = useState(initial),
    [active, setActive] = useState(items.find((i) => i.key !== initial)?.key ?? '');
  const [omitted, setOmitted] = useState(
    () => new Set(items.filter((i) => i.hidden).map((i) => i.key)),
  );
  const [samples, setSamples] = useState<Record<string, Sample>>({}),
    [errors, setErrors] = useState<Record<string, string>>({});
  const [strength, setStrength] = useState(100),
    [overrides, setOverrides] = useState<Record<string, GradePatch>>({});
  const [picking, setPicking] = useState(false),
    [compare, setCompare] = useState(false);
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    const cache = new Map<string, Sample>();
    async function measure(item: Placement): Promise<Sample> {
      const edit = { ...item.picture.edit, version: 1 as const },
        key = JSON.stringify([item.picture.assetId, edit]);
      const reused = cache.get(key);
      if (reused) return reused;
      const blob = await loadOfficePicture(item.picture.assetId, resolver, signal);
      const { colorMatch, ...rest } = edit;
      const rendered = await renderPlacedPhoto(blob, rest, signal);
      signal.throwIfAborted();
      const bitmap = await createImageBitmap(rendered);
      const s = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height)),
        canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * s));
      canvas.height = Math.max(1, Math.round(bitmap.height * s));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      try {
        if (!ctx) throw Error(t('当前设备无法渲染图片。'));
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } finally {
        bitmap.close();
      }
      const pixels = ctx!.getImageData(0, 0, canvas.width, canvas.height);
      const base = colorSignature(pixels),
        current = colorMatch ? colorSignature(applyColorMatch(pixels, colorMatch)) : base;
      if (!base || !current) throw Error(t('此图缺少可比较的中间调。'));
      const result = { pixels, base, current, thumbnail: canvas.toDataURL('image/png') };
      cache.set(key, result);
      return result;
    }
    void (async () => {
      for (const item of items) {
        if (signal.aborted) return;
        try {
          const result = await measure(item);
          if (!signal.aborted) setSamples((s) => ({ ...s, [item.key]: result }));
        } catch (e) {
          if (!signal.aborted) setErrors((s) => ({ ...s, [item.key]: errorMessage(e) }));
        }
      }
    })();
    return () => controller.abort();
  }, [items, resolver]);
  const target = items.find((i) => i.key === active),
    ref = items.find((i) => i.key === reference);
  const enabled = items.filter((i) => i.key !== reference && !omitted.has(i.key));
  const recipes = useMemo(() => {
    const updates = new Map<string, ColorMatch>(),
      source = samples[reference]?.current;
    if (source)
      for (const i of items) {
        const destination = samples[i.key]?.base;
        if (i.key === reference || !destination) continue;
        updates.set(i.key, {
          ...matchColor(source, destination, strength / 100),
          ...overrides[i.key],
        });
      }
    return updates;
  }, [reference, samples, items, strength, overrides]);
  const clear = () => {
    setPicking(false);
    setCompare(false);
  };
  function patch(value: GradePatch) {
    setOverrides((all) => ({ ...all, [active]: { ...all[active], ...value } }));
  }
  function pick(x: number, y: number) {
    const pixels = samples[active]?.pixels;
    if (!pixels) return;
    const col = Math.min(pixels.width - 1, Math.max(0, Math.floor(x * pixels.width))),
      row = Math.min(pixels.height - 1, Math.max(0, Math.floor(y * pixels.height)));
    const offset = 4 * (row * pixels.width + col);
    if (!pixels.data[offset + 3]) return;
    patch({ protect: [pixels.data[offset]!, pixels.data[offset + 1]!, pixels.data[offset + 2]!] });
    setPicking(false);
  }
  const grade = recipes.get(active);
  return (
    <Modal
      title={t('组照匹配')}
      profile="media"
      className="studio-dialog photo-match"
      onClose={close}
    >
      <div className="match-choices">
        <label>
          {t('参考照片')}
          <select
            aria-label={t('参考照片')}
            value={reference}
            onChange={(e) => {
              const next = e.target.value;
              setReference(next);
              if (next === active) setActive(reference);
              setOverrides({});
              clear();
            }}
          >
            {items.map((i) => (
              <option key={i.key} value={i.key}>
                {i.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('比较照片')}
          <select
            aria-label={t('比较照片')}
            value={active}
            onChange={(e) => {
              setActive(e.target.value);
              clear();
            }}
          >
            {items
              .filter((i) => i.key !== reference)
              .map((i) => (
                <option key={i.key} value={i.key}>
                  {i.label}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="match-pair">
        <figure>
          <div className="match-image">
            {ref && <PlacedPhoto picture={ref.picture} style={{}} />}
          </div>
          <figcaption>{t('参考照片')}</figcaption>
        </figure>
        <figure>
          <div className="match-image">
            {target &&
              (picking && samples[active] ? (
                <button
                  type="button"
                  className="match-picker"
                  aria-label={t('选择要保护的颜色')}
                  onClick={(e) => {
                    if (!e.detail) {
                      pick(0.5, 0.5);
                      return;
                    }
                    const img = e.currentTarget.querySelector('img')!,
                      r = img.getBoundingClientRect();
                    if (!img.naturalWidth || !r.width || !r.height) return;
                    const scale = Math.min(
                        r.width / img.naturalWidth,
                        r.height / img.naturalHeight,
                      ),
                      w = img.naturalWidth * scale,
                      h = img.naturalHeight * scale;
                    const x = (e.clientX - r.left - (r.width - w) / 2) / w,
                      y = (e.clientY - r.top - (r.height - h) / 2) / h;
                    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) pick(x, y);
                  }}
                >
                  <img alt={target.label} src={samples[active]!.thumbnail} />
                </button>
              ) : (
                <PlacedPhoto
                  picture={{
                    ...target.picture,
                    edit: {
                      ...target.picture.edit,
                      version: 1,
                      colorMatch: compare ? undefined : grade,
                    },
                  }}
                  style={{}}
                />
              ))}
          </div>
          <figcaption>{t(picking ? '点击原图取色' : compare ? '匹配前' : '匹配后')}</figcaption>
        </figure>
      </div>
      {errors[reference] || errors[active] ? (
        <p role="alert">{errors[reference] || errors[active]}</p>
      ) : (
        !grade && <p role="status">{t('读取中')}</p>
      )}
      <div className="match-strength">
        <label>
          {t('匹配强度')}
          <input
            aria-label={t('匹配强度')}
            type="range"
            min="0"
            max="100"
            value={strength}
            onChange={(e) => setStrength(+e.target.value)}
          />
          <output>{strength}%</output>
        </label>
        <button
          type="button"
          className="text-button"
          aria-pressed={compare}
          onClick={() => {
            setCompare(!compare);
            setPicking(false);
          }}
        >
          {t('查看匹配前')}
        </button>
      </div>
      {grade && (
        <details className="match-options">
          <summary>{t('单张微调')}</summary>
          {(['exposure', 'temperature', 'tint'] as const).map((key, i) => (
            <label key={key}>
              {t(['曝光', '色温', '色调'][i]!)}
              <input
                type="range"
                aria-label={t(['曝光', '色温', '色调'][i]!)}
                min={key === 'exposure' ? -5 : -100}
                max={key === 'exposure' ? 5 : 100}
                step={key === 'exposure' ? 0.01 : 1}
                value={grade[key]}
                onChange={(e) => patch({ [key]: +e.target.value })}
              />
              <output>{grade[key]}</output>
            </label>
          ))}
          <div>
            <button
              type="button"
              className="text-button"
              aria-pressed={picking}
              onClick={() => {
                setPicking(!picking);
                setCompare(false);
              }}
            >
              {t('保护取样色')}
            </button>
            {grade.protect && (
              <button
                type="button"
                className="text-button"
                onClick={() => patch({ protect: undefined })}
              >
                <span
                  className="match-swatch"
                  style={{ backgroundColor: 'rgb(' + grade.protect.join(',') + ')' }}
                />
                {t('清除保护色')}
              </button>
            )}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setOverrides((v) => {
                  const next = { ...v };
                  delete next[active];
                  return next;
                });
                clear();
              }}
            >
              {t('重置此张')}
            </button>
          </div>
        </details>
      )}
      <details className="match-targets">
        <summary>
          {t('应用范围')} · {enabled.length}
        </summary>
        <ul>
          {items
            .filter((i) => i.key !== reference)
            .map((i) => (
              <li key={i.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={!omitted.has(i.key)}
                    onChange={(e) =>
                      setOmitted((v) => {
                        const n = new Set(v);
                        if (e.target.checked) n.delete(i.key);
                        else n.add(i.key);
                        return n;
                      })
                    }
                  />
                  {i.label}
                </label>
                {errors[i.key] && <small>{errors[i.key]}</small>}
              </li>
            ))}
        </ul>
      </details>
      <button
        type="button"
        className="button button-primary"
        disabled={!enabled.length || enabled.some((i) => !recipes.has(i.key))}
        onClick={() => {
          const changes = new Map(enabled.map((i) => [i.key, recipes.get(i.key)!]));
          if (apply(changes)) close();
        }}
      >
        {t('应用到选中照片')}
      </button>
    </Modal>
  );
}
