import { useRef, useState } from 'react';
import { type PresentationDoc, type SlideElement, writePresentation } from '@ai-xiutu/contracts';
import { Modal } from '../components/Ui';
import { t } from '../i18n';
import { errorMessage } from '../lib/api';

const themes = {
  paper: {
    name: '原稿配色',
    background: '#FAFBF7',
    title: '#152F31',
    body: '#263C40',
    accent: '#247C70',
  },
  dark: {
    name: '深墨色',
    background: '#172A32',
    title: '#F8FAF8',
    body: '#DFEBE8',
    accent: '#78CCBE',
  },
  light: {
    name: '暖白色',
    background: '#FAF5EF',
    title: '#342B27',
    body: '#4E423C',
    accent: '#A45735',
  },
} as const;
type Theme = keyof typeof themes;
type TextBox = Extract<SlideElement, { kind: 'text' }>;

export function BriefOutline({
  deck,
  sourceTitle,
  onCreate,
  onClose,
}: {
  deck: PresentationDoc;
  sourceTitle: string;
  onCreate: (body: string) => Promise<void>;
  onClose: () => void;
}) {
  const [original] = useState(() =>
    deck.slides.map((slide) => {
      const [heading, ...body] = slide.elements.filter(
        (item): item is TextBox => item.kind === 'text',
      );
      return {
        headingId: heading?.id,
        title: heading?.text ?? slide.name,
        notes: slide.notes ?? body.map((item) => item.text).join('\n'),
      };
    }),
  );
  const [pages, setPages] = useState(() => original.map(({ title, notes }) => ({ title, notes })));
  const [index, setIndex] = useState(0);
  const [theme, setTheme] = useState<Theme>('paper');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const page = pages[index]!,
    source = original[index]!;
  function edit(field: 'title' | 'notes', text: string) {
    setPages((values) => values.map((p, i) => (i === index ? { ...p, [field]: text } : p)));
  }
  async function create() {
    if (inFlight.current || pages.some((p) => !p.title.trim())) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const palette = themes[theme];
      const slides = deck.slides.map((slide, i) => {
        const pageTitle = pages[i]!.title.trim();
        const elements = slide.elements.map((item) => {
          if (item.kind === 'text') {
            const heading = item.id === original[i]!.headingId;
            return {
              ...item,
              text: heading ? pageTitle : item.text,
              color: heading || item.bold ? palette.title : palette.body,
            };
          }
          return item.kind === 'shape' ? { ...item, color: palette.accent } : item;
        });
        return {
          ...slide,
          name: pageTitle.slice(0, 120),
          background: palette.background,
          elements,
          notes: pages[i]!.notes,
        };
      });
      const body = writePresentation({ ...deck, slides });
      if (!body) throw new Error(t('演示内容超过保存范围。'));
      await onCreate(body);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t('审阅演示提纲')}
      profile="detail"
      className="studio-dialog brief-outline-dialog"
      onClose={onClose}
      canClose={() => !inFlight.current}
    >
      <div className="brief-outline">
        <small>
          {sourceTitle} · V{deck.source!.version}
        </small>
        <div className="outline-choices">
          <label>
            {t('提纲页面')}
            <select
              aria-label={t('提纲页面')}
              value={index}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {pages.map((p, i) => (
                <option key={deck.slides[i]!.id} value={i}>
                  {i + 1} / {pages.length} · {p.title || '—'}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('演示配色')}
            <select
              aria-label={t('演示配色')}
              value={theme}
              onChange={(e) => setTheme(e.target.value as Theme)}
            >
              {(Object.keys(themes) as Theme[]).map((key) => (
                <option key={key} value={key}>
                  {t(themes[key].name)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t('本页标题')}
          <input
            aria-label={t('本页标题')}
            value={page.title}
            maxLength={120}
            required
            onChange={(e) => edit('title', e.target.value)}
          />
        </label>
        <label>
          {t('演讲者备注')}
          <textarea
            aria-label={t('演讲者备注')}
            rows={4}
            maxLength={4000}
            value={page.notes}
            onChange={(e) => edit('notes', e.target.value)}
          />
        </label>
        <details>
          <summary>{t('讲义原文')}</summary>
          <strong>{source.title}</strong>
          {source.notes && <p>{source.notes}</p>}
        </details>
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className="button button-primary"
          disabled={busy || pages.some((p) => !p.title.trim())}
          onClick={() => void create()}
        >
          {t('生成幻灯片')}
        </button>
      </div>
    </Modal>
  );
}
