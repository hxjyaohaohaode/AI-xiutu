import { useEffect, useState } from 'react';
import { documentFonts, type PresentationDoc, type PresentationSlide } from '@ai-xiutu/contracts';
import { Modal, InlineError } from '../components/Ui';
import { t } from '../i18n';
import { errorMessage } from '../lib/api';

export function SiteSettings({
  deck,
  page,
  title,
  onSave,
  onClose,
}: {
  deck: PresentationDoc;
  page: PresentationSlide;
  title: string;
  onSave: (d: PresentationDoc) => boolean;
  onClose: () => void;
}) {
  const [site, setSite] = useState<NonNullable<PresentationDoc['site']>>(
    deck.site ?? {
      layout: 'article',
      accent: '#215c53',
      background: '#ffffff',
      width: 1056,
      font: 'Aptos',
      navigation: true,
    },
  );
  const [name, setName] = useState(page.action?.label ?? ''),
    [target, setTarget] = useState(page.action?.href ?? '');
  const [preview, setPreview] = useState(false),
    [url, setUrl] = useState(''),
    [viewport, setViewport] = useState('100%'),
    [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  function draft(): PresentationDoc | null {
    let href = target.trim();
    if (name.trim()) {
      if (href.startsWith('#')) {
        if (!deck.slides.some((s) => '#slide-' + s.id === href && !s.hidden)) {
          setError(t('请选择可见的目标页面。'));
          return null;
        }
      } else {
        try {
          const u = new URL(href);
          if (
            !['https:', 'http:'].includes(u.protocol) ||
            !u.hostname ||
            u.username ||
            u.password ||
            href.length > 2048
          )
            throw Error();
          href = u.href;
        } catch {
          setError(t('请输入有效的网页地址。'));
          return null;
        }
      }
    }
    if (!Number.isInteger(site.width) || site.width < 480 || site.width > 1600) {
      setError(t('内容宽度须在 480 到 1600 像素之间。'));
      return null;
    }
    return {
      ...deck,
      site,
      slides: deck.slides.map((s) =>
        s.id === page.id
          ? { ...s, action: name.trim() ? { label: name.trim(), href } : undefined }
          : s,
      ),
    };
  }
  useEffect(() => {
    if (!preview) return;
    const current = draft();
    if (!current) {
      setPreview(false);
      return;
    }
    let active = true,
      objectUrl = '';
    setUrl('');
    setLoading(true);
    void import('./presentation-webpage')
      .then((m) => m.presentationWebpage(title, current))
      .then((blob) => {
        if (active) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [preview]);
  return (
    <Modal title={t('网页设计')} className="studio-dialog" wide onClose={onClose}>
      <div className="form-stack">
        {preview ? (
          <>
            <label className="field">
              {t('预览宽度')}
              <select
                aria-label={t('预览宽度')}
                value={viewport}
                onChange={(e) => setViewport(e.target.value)}
              >
                <option value="100%">{t('桌面')}</option>
                <option value="768px">768 px</option>
                <option value="390px">390 px</option>
              </select>
            </label>
            {url && (
              <iframe
                className="site-live-preview"
                title={t('网页预览')}
                style={{ width: viewport }}
                src={url}
                sandbox=""
                referrerPolicy="no-referrer"
              />
            )}
            {loading && <span role="status">{t('正在生成预览')}</span>}
          </>
        ) : (
          <>
            <div className="inline-actions">
              <label className="field">
                {t('页面布局')}
                <select
                  aria-label={t('页面布局')}
                  value={site.layout}
                  onChange={(e) =>
                    setSite({ ...site, layout: e.target.value as typeof site.layout })
                  }
                >
                  <option value="article">{t('单栏文章')}</option>
                  <option value="cards">{t('分区卡片')}</option>
                  <option value="split">{t('双栏内容')}</option>
                </select>
              </label>
              <label className="field">
                {t('内容宽度（像素）')}
                <input
                  type="number"
                  min={480}
                  max={1600}
                  value={site.width}
                  onChange={(e) => setSite({ ...site, width: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                {t('网页字体')}
                <select
                  value={site.font}
                  onChange={(e) => setSite({ ...site, font: e.target.value as typeof site.font })}
                >
                  {documentFonts.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="inline-actions">
              <label>
                {t('链接颜色')}
                <input
                  type="color"
                  value={site.accent}
                  onChange={(e) => setSite({ ...site, accent: e.target.value })}
                />
              </label>
              <label>
                {t('网页背景')}
                <input
                  type="color"
                  value={site.background}
                  onChange={(e) => setSite({ ...site, background: e.target.value })}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={site.navigation}
                  onChange={(e) => setSite({ ...site, navigation: e.target.checked })}
                />
                {t('生成分区导航')}
              </label>
            </div>
            <label className="field">
              {t('当前区块的按钮文字')}
              <input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {name.trim() && (
              <>
                <label className="field">
                  {t('跳转到区块')}
                  <select
                    aria-label={t('跳转到区块')}
                    value={target.startsWith('#') ? target : ''}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">{t('外部网页')}</option>
                    {deck.slides
                      .filter((s) => !s.hidden)
                      .map((s) => (
                        <option key={s.id} value={'#slide-' + s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </label>
                {!target.startsWith('#') && (
                  <label className="field">
                    {t('网页地址')}
                    <input
                      type="url"
                      value={target}
                      maxLength={2048}
                      onChange={(e) => setTarget(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
          </>
        )}
        <InlineError message={error} />
        <div className="inline-actions">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setError('');
              if (preview || draft()) setPreview(!preview);
            }}
          >
            {t(preview ? '返回设置' : '预览网页')}
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              setError('');
              const next = draft();
              if (next && onSave(next)) onClose();
            }}
          >
            {t('应用网页设计')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
