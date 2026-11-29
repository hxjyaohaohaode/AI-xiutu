import { useEffect, useRef, useState } from 'react';
import { channelClipping, sampleWhiteBalance } from '@ai-xiutu/editor';
import { t } from '../i18n';

type Sample = NonNullable<ReturnType<typeof sampleWhiteBalance>>;
export function PhotoProof({
  url,
  alt,
  sampling,
  clipping,
  onSample,
}: {
  url: string;
  alt: string;
  sampling: boolean;
  clipping: boolean;
  onSample: (sample: Sample) => void;
}) {
  const overlay = useRef<HTMLCanvasElement>(null),
    img = useRef<HTMLImageElement>(null);
  const [pixels, setPixels] = useState<{ url: string; data: ImageData }>(),
    [warning, setWarning] = useState('');
  const [counts, setCounts] = useState({ shadow: 0, highlight: 0 }),
    [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  useEffect(() => {
    if (!sampling && !clipping) return;
    let active = true;
    const image = img.current;
    if (!image) return;
    void image
      .decode()
      .then(() => {
        if (!active || !image.naturalWidth) return;
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw Error('canvas');
        ctx.drawImage(image, 0, 0);
        setPixels({ url, data: ctx.getImageData(0, 0, canvas.width, canvas.height) });
      })
      .catch(() => {
        if (active) setWarning(t('当前设备无法渲染图片。'));
      });
    return () => {
      active = false;
    };
  }, [url, sampling, clipping]);
  useEffect(() => {
    if (!clipping || pixels?.url !== url || !overlay.current) return;
    const { data } = pixels,
      result = channelClipping(data);
    const canvas = overlay.current;
    canvas.width = data.width;
    canvas.height = data.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(result.overlay, data.width, data.height), 0, 0);
    setCounts({ shadow: result.shadow, highlight: result.highlight });
  }, [pixels, url, clipping]);
  function pick(x: number, y: number) {
    if (!sampling || pixels?.url !== url) return;
    setCursor({ x, y });
    const sample = sampleWhiteBalance(pixels.data, x, y);
    if (sample) {
      setWarning('');
      onSample(sample);
    } else setWarning(t('此处过暗、过亮或透明，请改选中性色。'));
  }
  const image = <img ref={img} src={url} alt={alt} draggable={false} />;
  return (
    <div className="photo-proof">
      <div className="photo-proof-frame">
        {sampling ? (
          <button
            type="button"
            className="placed-photo-target"
            disabled={pixels?.url !== url}
            aria-label={t('选择中性取样点')}
            onClick={(e) => {
              if (!e.detail) {
                pick(cursor.x, cursor.y);
                return;
              }
              const box = img.current!.getBoundingClientRect();
              pick(
                Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
                Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
              );
            }}
            onKeyDown={(e) => {
              const offset: Record<string, [number, number]> = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
              };
              const move = offset[e.key];
              if (!move) return;
              e.preventDefault();
              const step = e.shiftKey ? 0.05 : 0.01;
              setCursor((c) => ({
                x: Math.max(0, Math.min(1, c.x + move[0] * step)),
                y: Math.max(0, Math.min(1, c.y + move[1] * step)),
              }));
            }}
          >
            {image}
            <i aria-hidden style={{ left: cursor.x * 100 + '%', top: cursor.y * 100 + '%' }} />
          </button>
        ) : (
          image
        )}
        {clipping && <canvas ref={overlay} aria-hidden />}
      </div>
      {clipping && pixels?.url === url && (
        <output>
          {t('阴影 {v0} · 高光 {v1} 像素', { v0: counts.shadow, v1: counts.highlight })}
        </output>
      )}
      {warning && <span role="status">{warning}</span>}
    </div>
  );
}
