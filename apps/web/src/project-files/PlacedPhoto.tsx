import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  placedPhotoRepairLimit,
  type PlacedPhotoEdit,
  type SlideElement,
} from '@ai-xiutu/contracts';
import { PlacedCurves } from './PlacedCurves';
import { PhotoProof } from './PhotoProof';
import { TOOLS } from '@ai-xiutu/editor';
import { Modal, InlineError } from '../components/Ui';
import { PrecisionRange } from '../editor/PrecisionRange';
import { t } from '../i18n';
import { errorMessage } from '../lib/api';
import { OfficeAssetUrl } from './office-asset-url';
import { loadOfficePicture } from './office-images';
import { renderPlacedPhoto } from './placed-photo';

type Picture = Extract<SlideElement, { kind: 'image' }>;
const neutral: PlacedPhotoEdit = { version: 1 };

function usePhoto(assetId: string, edit: PlacedPhotoEdit) {
  const resolver = useContext(OfficeAssetUrl);
  const url = resolver ? resolver(assetId) : '/v1/assets/' + assetId + '/file';
  const [source, setSource] = useState<{ url: string; blob?: Blob; error?: string }>();
  const [result, setResult] = useState<{ key: string; image?: string; error?: string }>();
  const recipe = JSON.stringify(edit);
  const key = url + ':' + recipe;
  useEffect(() => {
    const controller = new AbortController();
    void loadOfficePicture(assetId, resolver, controller.signal)
      .then((blob) => {
        if (!controller.signal.aborted) setSource({ url, blob });
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setSource({ url, error: errorMessage(cause) });
      });
    return () => controller.abort();
  }, [assetId, url, resolver]);
  useEffect(() => {
    if (source?.url !== url || !source.blob) return;
    const controller = new AbortController();
    let objectUrl = '';
    const blob = source.blob;
    const timer = setTimeout(() => {
      void renderPlacedPhoto(blob, JSON.parse(recipe), controller.signal)
        .then((rendered) => {
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(rendered);
          setResult({ key, image: objectUrl });
        })
        .catch((cause) => {
          if (!controller.signal.aborted) setResult({ key, error: errorMessage(cause) });
        });
    }, 90);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, url, recipe, key]);
  return {
    url,
    image: result?.key === key ? result.image : undefined,
    error: (source?.url === url && source.error) || (result?.key === key && result.error) || '',
  };
}

export function PlacedPhoto({ picture, style }: { picture: Picture; style: CSSProperties }) {
  const preview = usePhoto(picture.assetId, picture.edit ?? neutral);
  return preview.image ? (
    <img draggable={false} src={preview.image} alt={picture.alt} style={style} />
  ) : (
    <span role="status">{t(preview.error || '正在生成预览')}</span>
  );
}

export function PlacedPhotoDialog({
  picture,
  onApply,
  onClose,
}: {
  picture: Picture;
  onApply: (edit?: PlacedPhotoEdit) => void;
  onClose: () => void;
}) {
  const [edit, setEdit] = useState<PlacedPhotoEdit>(picture.edit ?? neutral);
  const [group, setGroup] = useState('light');
  const [compare, setCompare] = useState(false);
  const [sampling,setSampling] = useState(false), [clipping,setClipping] = useState(false);
  const [sampleLimited,setSampleLimited] = useState(false);
  const [radius, setRadius] = useState(2);
  const press = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const repairing = group === 'healing';
  const points = edit.healing?.points ?? [];
  const preview = usePhoto(
    picture.assetId,
    repairing && !compare ? { version: 1, healing: edit.healing } :
      compare || sampling ? {version:1,rotation:edit.rotation,flipX:edit.flipX,flipY:edit.flipY,crop:edit.crop} : edit,
  );
  function repairAt(x: number, y: number) {
    if (points.length >= placedPhotoRepairLimit) return;
    setCursor({ x, y });
    setEdit((previous) => ({
      ...previous,
      healing: {
        recipeVersion: 4,
        points: [...(previous.healing?.points ?? []), { x, y, radius: radius / 100 }].slice(
          0,
          placedPhotoRepairLimit,
        ),
      },
    }));
  }
  const crop = edit.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const margins = {
    left: crop.x,
    top: crop.y,
    right: 1 - crop.x - crop.width,
    bottom: 1 - crop.y - crop.height,
  };
  function trim(side: keyof typeof margins, percent: number) {
    const m = { ...margins, [side]: percent / 100 };
    const rounded = (v: number) => Math.round(v * 10000) / 10000;
    setEdit({
      ...edit,
      crop: {
        x: rounded(m.left),
        y: rounded(m.top),
        width: rounded(1 - m.left - m.right),
        height: rounded(1 - m.top - m.bottom),
      },
    });
  }
  return (
    <Modal
      title={t('原位修图')}
      subtitle={picture.alt}
      className="studio-dialog placed-photo-modal"
      wide
      onClose={onClose}
    >
      <div className="placed-photo-layout">
        <div className="placed-photo-preview">
          {preview.image &&
            (repairing && !compare ? (
              <button
                type="button"
                className="placed-photo-target"
                aria-label={t('选择照片上的修复点')}
                disabled={points.length >= placedPhotoRepairLimit}
                onKeyDown={(event) => {
                  const step = event.shiftKey ? 0.05 : 0.01;
                  const movement: Record<string, [number, number]> = {
                    ArrowLeft: [-step, 0],
                    ArrowRight: [step, 0],
                    ArrowUp: [0, -step],
                    ArrowDown: [0, step],
                  };
                  const d = movement[event.key];
                  if (!d) return;
                  event.preventDefault();
                  setCursor((old) => ({
                    x: Math.max(0, Math.min(1, old.x + d[0])),
                    y: Math.max(0, Math.min(1, old.y + d[1])),
                  }));
                }}
                onPointerDown={(event) => {
                  press.current = null;
                  if (!event.isPrimary || event.button !== 0) return;
                  const picture = event.currentTarget.querySelector('img');
                  if (!picture?.complete || !picture.naturalWidth) return;
                  const rect = picture.getBoundingClientRect();
                  const x = (event.clientX - rect.left) / rect.width,
                    y = (event.clientY - rect.top) / rect.height;
                  if (x >= 0 && x <= 1 && y >= 0 && y <= 1)
                    press.current = { x, y, clientX: event.clientX, clientY: event.clientY };
                }}
                onPointerCancel={() => {
                  press.current = null;
                }}
                onClick={(event) => {
                  if (!event.detail) {
                    repairAt(cursor.x, cursor.y);
                    return;
                  }
                  const selected = press.current;
                  press.current = null;
                  if (
                    selected &&
                    Math.hypot(
                      event.clientX - selected.clientX,
                      event.clientY - selected.clientY,
                    ) <= 8
                  )
                    repairAt(selected.x, selected.y);
                }}
              >
                <img src={preview.image} alt={picture.alt} />
                <i
                  aria-hidden="true"
                  style={{ left: cursor.x * 100 + '%', top: cursor.y * 100 + '%' }}
                />
              </button>
            ) : (
              <PhotoProof url={preview.image} alt={picture.alt} sampling={sampling && !compare} clipping={clipping && !compare}
                onSample={sample => { setEdit(old => ({...old,temperature:sample.temperature,tint:sample.tint,neutralReference:sample.rgb}));
                  setSampleLimited(sample.limited);setSampling(false); }}/>
            ))}
          {!preview.image && !preview.error && (
            <span role="status">{t('正在生成预览')}</span>
          )}
        </div>
        <div>
          <div className="inline-actions placed-photo-tabs">
            {(
              [
                ['light', '光线'],
                ['healing', '点修复'],
                ['color', '色彩'],
                ['detail', '细节'],
                ['curves', '曲线'],
                ['geometry', '构图'],
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                className="text-button"
                aria-pressed={group === value}
                key={value}
                onClick={() => { setGroup(value);setSampling(false);setClipping(false); }}
              >
                {t(label)}
              </button>
            ))}
          </div>
          {group === 'color' && <div className="inline-actions">
            <button type="button" className="text-button" aria-pressed={sampling} onClick={() => {setSampling(!sampling);setCompare(false);setClipping(false);}}>{t('中性取样')}</button>
            {edit.neutralReference && <output>{'RGB ' + edit.neutralReference.join(' · ')}{sampleLimited && ' · ' + t('已达调节上限')}</output>}
          </div>}
          {group === 'light' && <button type="button" className="text-button" aria-pressed={clipping}
            onClick={() => { setClipping(!clipping);setCompare(false); }}>{t('高光阴影溢出警告')}</button>}
          {repairing && (
            <div className="stack-form">
              <p>{t('在原图上点选污点。键盘可用方向键定位，回车修复。')}</p>
              <PrecisionRange
                label={t('修复半径')}
                unit="%"
                value={radius}
                min={0.3}
                max={8}
                step={0.1}
                onChange={setRadius}
              />
              <div className="inline-actions">
                <small aria-live="polite">
                  {t('修复点')} {points.length}/{placedPhotoRepairLimit}
                </small>
                <button
                  type="button"
                  className="text-button"
                  disabled={!points.length}
                  onClick={() =>
                    setEdit({
                      ...edit,
                      healing:
                        points.length > 1
                          ? { recipeVersion: 4, points: points.slice(0, -1) }
                          : undefined,
                    })
                  }
                >
                  {t('撤销上一处修复')}
                </button>
              </div>
            </div>
          )}
          {TOOLS.filter((tool) => tool.group === group).map((tool) => (
            <PrecisionRange
              key={tool.id}
              label={t(tool.label)}
              value={edit[tool.id] ?? 0}
              min={tool.min}
              max={tool.max}
              step={tool.step}
              unit={tool.unit}
              onChange={(value) => setEdit((current) => ({ ...current, [tool.id]: value }))}
              onReset={() => setEdit((current) => ({ ...current, [tool.id]: 0 }))}
            />
          ))}
          {group === 'curves' && (
            <PlacedCurves
              curves={edit.curves}
              onChange={(curves) => setEdit({ ...edit, curves })}
            />
          )}
          {group === 'geometry' && (
            <>
              <label className="field">
                {t('旋转')}
                <select
                  value={edit.rotation ?? 0}
                  onChange={(event) =>
                    setEdit({
                      ...edit,
                      rotation: Number(event.target.value) as PlacedPhotoEdit['rotation'],
                    })
                  }
                >
                  {[0, 90, 180, 270].map((v) => (
                    <option key={v} value={v}>
                      {v}°
                    </option>
                  ))}
                </select>
              </label>
              <div className="inline-actions">
                {(['flipX', 'flipY'] as const).map((k) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      checked={!!edit[k]}
                      onChange={(event) => setEdit({ ...edit, [k]: event.target.checked })}
                    />
                    {t(k === 'flipX' ? '水平翻转' : '垂直翻转')}
                  </label>
                ))}
              </div>
              {(
                [
                  ['left', '左侧裁剪', 'right'],
                  ['right', '右侧裁剪', 'left'],
                  ['top', '上侧裁剪', 'bottom'],
                  ['bottom', '下侧裁剪', 'top'],
                ] as const
              ).map(([k, label, opposite]) => (
                <PrecisionRange
                  key={k}
                  label={t(label)}
                  unit="%"
                  value={Math.round(margins[k] * 100)}
                  min={0}
                  max={Math.max(0, 98 - Math.round(margins[opposite] * 100))}
                  step={1}
                  onChange={(v) => trim(k, v)}
                />
              ))}
            </>
          )}
        </div>
      </div>
      <p className="control-note">
        {t('用于排版的图片最长边为 1920 像素。仅修改当前使用位置，原素材保留。')}
      </p>
      <InlineError message={preview.error} />
      <div className="inline-actions">
        <button
          type="button"
          className="text-button"
          aria-pressed={compare}
          onClick={() => {setCompare(!compare);setSampling(false);setClipping(false);}}
        >
          {t('对比原图')}
        </button>
        <button type="button" className="text-button" onClick={() => {setEdit(neutral);setSampling(false);setSampleLimited(false);}}>
          {t('重置')}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={!preview.image || !!preview.error || sampling}
          onClick={() => onApply(edit === neutral ? undefined : edit)}
        >
          {t('应用到此处')}
        </button>
      </div>
    </Modal>
  );
}
