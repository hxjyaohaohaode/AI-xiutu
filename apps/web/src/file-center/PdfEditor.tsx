import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CaretLeft,
  CaretRight,
  ArrowCounterClockwise,
  ArrowClockwise,
  DotsThree,
} from '@phosphor-icons/react';
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { t } from '../i18n';
import { OfficeMenu } from '../project-files/OfficeMenu';
import type { Item } from './archives';
import { Skeleton } from './Skeleton';

GlobalWorkerOptions.workerSrc = workerUrl;
type PageEntry = { original: number; turn: number };
type Props = {
  item: Item;
  blob: Blob;
  onDirty: (value: boolean) => void;
  onCopy: (blob: Blob) => void;
};

export function PdfEditor({ item, blob, onDirty, onCopy }: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [originalUrl, setOriginalUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [renderVersion, setRenderVersion] = useState('');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState('1');
  const { width, height } = size;
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const modified = pages.some((entry, at) => entry.turn || entry.original !== at);
  useEffect(() => {
    onDirty(modified);
  }, [modified, onDirty]);
  useEffect(() => {
    mounted.current = true;
    let alive = true;
    const url = URL.createObjectURL(blob);
    setOriginalUrl(url);
    const resources = new URL(import.meta.env.BASE_URL + 'pdf-assets/', window.location.origin)
      .href;
    const task = getDocument({
      url,
      cMapUrl: resources + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: resources + 'standard_fonts/',
      wasmUrl: resources + 'wasm/',
      iccUrl: resources + 'iccs/',
    });
    task.promise
      .then((document) => {
        if (!alive) return;
        setPages(
          Array.from({ length: document.numPages }, (_, original) => ({ original, turn: 0 })),
        );
        setDoc(document);
      })
      .catch((cause) => {
        if (alive) setError(String(cause.message || cause));
      });
    return () => {
      alive = false;
      mounted.current = false;
      void task.destroy();
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  useLayoutEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({
          width: Math.floor(entry.contentRect.width),
          height: Math.floor(entry.contentRect.height),
        });
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const selected = pages[index];
  useEffect(() => {
    const host = paper.current;
    if (!doc || !selected || !width || !host) return;
    let alive = true,
      render: RenderTask | undefined,
      text: TextLayer | undefined;
    setRenderVersion('');
    const draw = async () => {
      const page = await doc.getPage(selected.original + 1);
      if (!alive) return;
      const rotation = (page.rotate + selected.turn) % 360;
      const unit = page.getViewport({ scale: 1, rotation });
      const fit = Math.min(width, 920) / unit.width;
      const scale =
        zoom === 'page' ? Math.min(fit, Math.max(1, height) / unit.height) : fit * Number(zoom);
      const view = page.getViewport({ scale, rotation });
      const pixelRatio = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(12_000_000 / (view.width * view.height)),
      );
      const canvas = document.createElement('canvas');
      const layer = document.createElement('div');
      layer.className = 'fc-pdf-text';
      host.style.width = view.width + 'px';
      host.style.height = view.height + 'px';
      host.style.setProperty('--total-scale-factor', String(scale * page.userUnit));
      canvas.width = Math.max(1, Math.round(view.width * pixelRatio));
      canvas.height = Math.max(1, Math.round(view.height * pixelRatio));
      host.replaceChildren(canvas, layer);
      render = page.render({
        canvas,
        viewport: view,
        transform: [pixelRatio, 0, 0, pixelRatio, 0, 0],
      });
      text = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport: view,
      });
      await Promise.all([render.promise, text.render()]);
      if (alive) setRenderVersion(selected.original + ':' + rotation + ':' + zoom + ':' + width);
    };
    void draw().catch((cause) => {
      if (alive) setError(String(cause.message || cause));
    });
    return () => {
      alive = false;
      render?.cancel();
      text?.cancel();
    };
  }, [doc, selected, width, height, zoom]);
  function rotate(delta: number) {
    setPages((previous) =>
      previous.map((entry, at) =>
        at === index ? { ...entry, turn: (entry.turn + delta + 360) % 360 } : entry,
      ),
    );
  }
  function move(delta: number) {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    const next = pages.slice();
    next.splice(target, 0, next.splice(index, 1)[0]!);
    setPages(next);
    setIndex(target);
  }
  async function save() {
    if (saving || !modified) return;
    setSaving(true);
    setError('');
    try {
      const { PDFDocument, degrees } = await import('pdf-lib');
      const result = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false });
      const originals = result.getPages(),
        order = originals.slice();
      for (const [at, entry] of pages.entries()) {
        const page = originals[entry.original]!;
        if (entry.turn) page.setRotation(degrees((page.getRotation().angle + entry.turn) % 360));
        const from = order.indexOf(page);
        if (from !== at) {
          result.removePage(from);
          result.insertPage(at, page);
          order.splice(at, 0, order.splice(from, 1)[0]!);
        }
      }
      const bytes = await result.save();
      if (mounted.current) onCopy(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mounted.current) setSaving(false);
    }
  }
  const native = originalUrl && (
    <a href={originalUrl + '#navpanes=0&view=FitH'} target="_blank" rel="noopener noreferrer">
      {t('打开原始 PDF')}
    </a>
  );
  return (
    <div className="fc-pdf-workspace">
      {doc && (
        <div className="fc-local-tools" role="group" aria-label={t('PDF 页面工具')}>
          <button
            type="button"
            className="office-command"
            title={t('上一页')}
            aria-label={t('上一页')}
            disabled={!index || saving}
            onClick={() => setIndex(index - 1)}
          >
            <CaretLeft size={18} />
          </button>
          <span className="fc-pdf-page-count" aria-live="polite">
            {index + 1} / {pages.length}
          </span>
          <button
            type="button"
            className="office-command"
            title={t('下一页')}
            aria-label={t('下一页')}
            disabled={index + 1 >= pages.length || saving}
            onClick={() => setIndex(index + 1)}
          >
            <CaretRight size={18} />
          </button>
          <button
            type="button"
            className="office-command"
            title={t('向左旋转页面')}
            aria-label={t('向左旋转页面')}
            disabled={saving}
            onClick={() => rotate(-90)}
          >
            <ArrowCounterClockwise size={18} />
          </button>
          <button
            type="button"
            className="office-command"
            title={t('向右旋转页面')}
            aria-label={t('向右旋转页面')}
            disabled={saving}
            onClick={() => rotate(90)}
          >
            <ArrowClockwise size={18} />
          </button>
          <OfficeMenu label="页面操作" icon={<DotsThree size={20} weight="bold" />}>
            <label>
              {t('页面缩放')}{' '}
              <select
                aria-label={t('页面缩放')}
                value={zoom}
                onChange={(event) => setZoom(event.target.value)}
              >
                <option value="page">{t('适合整页')}</option>
                {[0.75, 1, 1.25, 1.5, 2, 3].map((n) => (
                  <option value={n} key={n}>
                    {100 * n}%
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="fc-ghost"
              disabled={!index || saving}
              onClick={() => move(-1)}
            >
              {t('前移一页')}
            </button>
            <button
              type="button"
              className="fc-ghost"
              disabled={index + 1 >= pages.length || saving}
              onClick={() => move(1)}
            >
              {t('后移一页')}
            </button>
            {native}
          </OfficeMenu>
          {modified && (
            <button
              type="button"
              className="fc-primary"
              disabled={saving}
              onClick={() => void save()}
            >
              {t('另存副本')}
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="fc-banner" role="alert">
          {error} {native}
        </div>
      )}
      {!doc && !error && <Skeleton shape="page" />}
      <div className="fc-pdf-viewport" ref={viewport}>
        <div
          ref={paper}
          className="fc-pdf-paper"
          aria-label={item.name}
          data-rendered={renderVersion || undefined}
        />
      </div>
    </div>
  );
}
