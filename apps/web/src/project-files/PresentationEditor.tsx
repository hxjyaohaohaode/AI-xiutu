import { OfficeMenu } from './OfficeMenu';
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  CaretLeft, CaretRight, SlidersHorizontal,
  ArrowClockwise,
  ArrowCounterClockwise,
  ChartLine,
  Image,
  AlignLeft,
  AlignCenterHorizontal,
  AlignRight,
  AlignTop,
  AlignCenterVertical,
  AlignBottom,
  ArrowsOutLineHorizontal,
  ArrowsOutLineVertical,
  Plus,
  Play,
  FilmStrip,
  LockSimple,
  SquaresFour,
  TextT,
} from '@phosphor-icons/react';
import {
  documentFonts,
  documentFontCss,
  canvasFormats, canvasFrame, slideSize,
  writePresentation,
  type OfficeChartSnapshot,
  type PresentationDoc,
  type PresentationSlide,
  type SlideElement,
} from '@ai-xiutu/contracts';
import type { ProjectDocument } from '../lib/types';
import { api, errorMessage } from '../lib/api';
import { t, useLocale } from '../i18n';
import {
  chartDataUrl,
  officeDataTable,
  snapshotSvg,
  snapshotTable,
  type DataTable,
} from '@ai-xiutu/contracts/office-data';
import { blankSlide, fitBox, newBox, snapBox } from './presentation-model';
import { SlideMotionPanel, TimeField, objectLabel } from './SlideMotionPanel';
import { copySlide, copySlideObject } from './slide-motion';
import { SlideShow } from './SlideShow';
import { PhotoMatchDialog, photoPlacements } from './PhotoMatchDialog';
import { PlacedPhoto, PlacedPhotoDialog } from './PlacedPhoto';
import { SiteSettings } from './SiteSettings';
import { PageDownload } from './PageDownload';
import { useOfficeImages } from './useOfficeImages';
import { OfficeImageImport } from './OfficeImageImport';
import { OfficeAssetUrl } from './office-asset-url';
import { alignElements, distributeElements, matchSize, type AlignMode } from './presentation-arrange';

const ChartDesigner = lazy(() => import('./ChartDesigner').then((m) => ({ default: m.ChartDesigner })));
import './presentation-editor.css';

const percent = (value: number, extent: number) => String((100 * value) / extent) + '%';
export const slidePosition = (item: SlideElement): CSSProperties => ({
  left: percent(item.x, slideSize.width),
  top: percent(item.y, slideSize.height),
  width: percent(item.width, slideSize.width),
  height: percent(item.height, slideSize.height),
});


function slideTextStyle(element: Extract<SlideElement, {kind: 'text'}>): CSSProperties {
  return {
    transform: 'rotate(' + element.rotation + 'deg)',
    color: element.color, fontFamily: documentFontCss(element.font),
    fontWeight: element.bold ? 700 : 400, fontSize: percent(element.size, 960).replace('%', 'cqw'),
    textAlign: element.align,
  };
}

export function SlideContent({ element }: { element: SlideElement }) {
  const resolveAsset = useContext(OfficeAssetUrl);
  const image = useMemo(() => {
    if (element.kind !== 'chart') return null;
    try {
      return chartDataUrl(snapshotSvg(element.chart));
    } catch {
      return null;
    }
  }, [element]);
  const rotation = { transform: 'rotate(' + element.rotation + 'deg)', ...(element.kind === 'image' && element.fit === 'stretch' ? { objectFit: 'fill' as const } : {}) };
  if (element.kind === 'chart')
    return image ? (
      <img draggable={false} src={image} alt={element.chart.title} style={rotation} />
    ) : (
      <span role="status">{t('图表数据不可用')}</span>
    );
  if (element.kind === 'image' && element.edit) return <PlacedPhoto picture={element} style={rotation}/>;
  if (element.kind === 'image')
    return (
      <img
        draggable={false}
        src={resolveAsset ? resolveAsset(element.assetId) : '/v1/assets/' + element.assetId + '/file'}
        alt={element.alt}
        style={rotation}
      />
    );
  if (element.kind === 'shape')
    return (
      <span
        className="slide-shape"
        style={{
          ...rotation,
          backgroundColor: element.color,
          borderRadius: element.shape === 'ellipse' ? '50%' : 0,
        }}
      />
    );
  return (
    <span
      className="slide-text"
      style={slideTextStyle(element)}
    >
      {element.text}
    </span>
  );
}

export function PresentationPreview({ document }: { document: PresentationDoc }) {
  const [page, setPage] = useState(0);
  const slide = document.slides[Math.min(page, document.slides.length - 1)]!;
  return (
    <section className="presentation-preview" aria-label={t('演示预览')}>
      <div className="slide-canvas" style={{ backgroundColor: slide.background, aspectRatio: canvasFrame(document.canvas).ratio }}>
        {slide.elements.map((element) => (
          <div className="slide-object" key={element.id} style={slidePosition(element)}>
            <SlideContent element={element} />
          </div>
        ))}
      </div>
      {document.slides.length > 1 && (
        <select
          aria-label={t('幻灯片')}
          value={page}
          onChange={(e) => setPage(e.target.selectedIndex)}
        >
          {document.slides.map((item, i) => (
            <option key={item.id} value={i}>
              {item.name || t('幻灯片') + ' ' + (i + 1)}
            </option>
          ))}
        </select>
      )}
    </section>
  );
}

const canvasNames = { wide: '宽屏 16∶9', classic: '标准 4∶3', square: '方形 1∶1', portrait: '海报 4∶5', story: '竖屏 9∶16' } as const;
type Gesture = {
  pointer: number;
  item: SlideElement;
  x: number;
  y: number;
  scale: number;
  scaleY: number;
  type: 'move' | 'resize';
};
type Preview = { element: SlideElement; x?: number; y?: number };
export function PresentationEditor({
  document,
  title,
  projectId,
  sources,
  readOnly,
  onChange,
}: {
  document: PresentationDoc;
  title: string;
  projectId: string;
  sources: ProjectDocument[];
  readOnly: boolean;
  onChange: (value: string) => boolean;
}) {
  useLocale();
  const [siteOpen,setSiteOpen] = useState(false);
  const [motionOpen,setMotionOpen] = useState(false), [show,setShow] = useState(false);
  const [copied,setCopied] = useState<ReturnType<typeof copySlideObject> | null>(null);
  const draggedPage = useRef<string | null>(null);
  const [pagesOpen, setPagesOpen] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [editingText, setEditingText] = useState<string | null>(null);
  const textHasUndoEntry = useRef(false);
  const [pageId, setPageId] = useState(document.slides[0]!.id);
  const [selectedId, setSelectedIdState] = useState<string | null>(null);
  // Multi-selection for align/distribute: Shift, ⌘ or Ctrl adds or removes objects.
  const [group, setGroup] = useState<string[]>([]);
  const setSelectedId = (id: string | null) => {
    setSelectedIdState(id);
    setGroup(id ? [id] : []);
  };
  const toggleGroup = (id: string) => {
    setGroup((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
      setSelectedIdState(next.at(-1) ?? null);
      return next;
    });
  };
  const [preview, setPreview] = useState<Preview | null>(null);
  const [insert, setInsert] = useState<'image' | 'chart' | null>(null);
  const { assets, loadAssets, addAsset } = useOfficeImages(projectId);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [keepCrop, setKeepCrop] = useState(true);
  const [assetId, setAssetId] = useState('');
  const pictures=useMemo(()=>photoPlacements(document),[document.slides]);
  const photoKey=JSON.stringify(pictures.map(i=>[i.key,i.picture.assetId,i.picture.edit]));
  const [photoMatch,setPhotoMatch]=useState<{key:string;reference:string}|null>(null);
  const [editingPicture, setEditingPicture] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState('');
  // Chart designer: insert from a data document, or edit the selected chart element.
  const [designer, setDesigner] = useState<
    | { mode: 'insert'; table: DataTable; source: ProjectDocument }
    | { mode: 'edit'; elementId: string; chart: OfficeChartSnapshot }
    | null
  >(null);
  const [error, setError] = useState('');
  const [resourceLoading, setResourceLoading] = useState(false);
  const binding = useRef<Gesture | null>(null),
    lastPointer = useRef<Preview | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const undoStack = useRef<PresentationDoc[]>([]),
    redoStack = useRef<PresentationDoc[]>([]);
  const slide = document.slides.find((item) => item.id === pageId) ?? document.slides[0]!;
  const selected = slide.elements.find((item) => item.id === selectedId);

  useEffect(() => {
    if (insert !== 'image' && !editingPicture) return;
    const controller = new AbortController();
    setResourceLoading(true);
    loadAssets(controller.signal)
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorMessage(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setResourceLoading(false);
      });
    return () => controller.abort();
  }, [loadAssets, insert, editingPicture]);
  useEffect(() => {
    window.addEventListener('blur', cancelGesture);
    return () => window.removeEventListener('blur', cancelGesture);
  }, []);

  function store(next: PresentationDoc) {
    const body = writePresentation(next);
    if (!body || !onChange(body)) {
      setError(t('演示内容超过保存范围。'));
      return false;
    }
    setError('');
    return true;
  }
  function commit(next: PresentationDoc) {
    if (readOnly || !store(next)) return false;
    undoStack.current = [...undoStack.current.slice(-31), document];
    redoStack.current = [];
    return true;
  }
  function stepHistory(direction: 'undo' | 'redo') {
    const stack = direction === 'undo' ? undoStack.current : redoStack.current;
    const target = direction === 'undo' ? redoStack.current : undoStack.current;
    const next = stack.at(-1);
    if (readOnly || !next || !store(next)) return;
    stack.pop();
    target.push(document);
    setSelectedId(null);
  }
  function updateSlide(value: PresentationSlide) {
    return commit({
      ...document,
      slides: document.slides.map((item) => (item.id === slide.id ? value : item)),
    });
  }
  function setElement(element: SlideElement) {
    const previous = slide.elements.find(item => item.id === element.id);
    if (previous?.positionLocked) {
      element = { ...element, x: previous.x, y: previous.y, width: previous.width, height: previous.height, rotation: previous.rotation };
    }
    updateSlide({
      ...slide,
      elements: slide.elements.map((item) => (item.id === element.id ? fitBox(element) : item)),
    });
  }
  function startTextEdit(id: string) {
    cancelGesture(); setSelectedId(id); setPropertiesOpen(false);
    textHasUndoEntry.current = false; setEditingText(id);
  }
  function typeOnSlide(element: Extract<SlideElement, {kind: 'text'}>, text: string) {
    if (readOnly || text === element.text) return;
    const next = { ...document, slides: document.slides.map(page => page.id !== slide.id ? page : {
      ...page, elements: page.elements.map(item => item.id === element.id ? { ...element, text } : item),
    }) };
    if (textHasUndoEntry.current) store(next);
    else if (commit(next)) textHasUndoEntry.current = true;
  }
  const arrangeIds = group.length ? group : selectedId ? [selectedId] : [];
  function arrange(next: SlideElement[]) {
    updateSlide({ ...slide, elements: next.map((item, i) => slide.elements[i]?.positionLocked ? slide.elements[i]! : fitBox(item)) });
  }
  function addElement(element: SlideElement) {
    if (updateSlide({ ...slide, elements: [...slide.elements, element] })) {
      setSelectedId(element.id);
      setInsert(null);
    }
  }
  function addPage(copy = false) {
    const name = t('幻灯片') + ' ' + (document.slides.length + 1);
    const next = copy ? copySlide(slide, name) : blankSlide(name);
    const slides = [...document.slides];
    slides.splice(slides.indexOf(slide) + 1, 0, next);
    if (commit({ ...document, slides })) {
      setPageId(next.id);
      setSelectedId(null);
    }
  }
  function removePage() {
    if (document.slides.length === 1) return;
    const index = document.slides.indexOf(slide);
    const slides = document.slides.filter((item) => item.id !== slide.id);
    if (commit({ ...document, slides })) {
      setPageId(slides[Math.max(0, index - 1)]!.id);
      setSelectedId(null);
    }
  }
  function movePage(direction: number) {
    const slides = [...document.slides],
      i = slides.indexOf(slide),
      j = i + direction;
    if (!slides[j]) return;
    [slides[i], slides[j]] = [slides[j]!, slides[i]!];
    commit({ ...document, slides });
  }
  function pasteObject(value = copied, offset = false) {
    if (!value || readOnly || slide.elements.length >= 64) return;
    const id = crypto.randomUUID();
    const item = fitBox({ ...value.item, id, x: value.item.x + (offset ? 24 : 0), y: value.item.y + (offset ? 24 : 0) });
    const cues = [...(slide.cues ?? []), ...value.cues.map(cue => ({...cue, elementId: id}))];
    if (updateSlide({ ...slide, elements: [...slide.elements, item], cues: cues.length ? cues : undefined })) setSelectedId(id);
  }
  function removeElement(id: string) {
    if (updateSlide({ ...slide, cues: slide.cues?.filter(cue => cue.elementId !== id), elements: slide.elements.filter((item) => item.id !== id) }))
      setSelectedId(null);
  }
  function moveElement(direction: number) {
    const elements = [...slide.elements],
      i = elements.findIndex((item) => item.id === selectedId),
      j = i + direction;
    if (i < 0 || !elements[j]) return;
    [elements[i], elements[j]] = [elements[j]!, elements[i]!];
    updateSlide({ ...slide, elements });
  }
  function startGesture(
    event: PointerEvent<HTMLButtonElement>,
    item: SlideElement,
    type: Gesture['type'],
  ) {
    if (event.button !== 0 || binding.current) return;
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      event.preventDefault();
      toggleGroup(item.id);
      return;
    }
    if (!group.includes(item.id) || group.length < 2) setSelectedId(item.id);
    else setSelectedIdState(item.id);
    if (readOnly || item.positionLocked || !stage.current) return;
    const { width, height } = stage.current.getBoundingClientRect();
    if (!width || !height) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    binding.current = {
      pointer: event.pointerId,
      item,
      x: event.clientX,
      y: event.clientY,
      scale: slideSize.width / width,
      scaleY: slideSize.height / height,
      type,
    };
  }
  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const state = binding.current;
    if (!state || event.pointerId !== state.pointer) return;
    const dx = (event.clientX - state.x) * state.scale,
      dy = (event.clientY - state.y) * state.scaleY;
    if (!lastPointer.current && Math.hypot(dx, dy) < 3 * state.scale) return;
    const item = state.item;
    const next =
      state.type === 'move'
        ? snapBox(
            fitBox({ ...item, x: item.x + dx, y: item.y + dy }),
            slide.elements,
            6 * state.scale,
          )
        : {
            element: fitBox({
              ...item,
              width: Math.min(item.width + dx, slideSize.width - item.x),
              height: Math.min(item.height + dy, slideSize.height - item.y),
            }),
          };
    lastPointer.current = next;
    setPreview(next);
  }
  function cancelGesture() {
    binding.current = null;
    lastPointer.current = null;
    setPreview(null);
  }
  function finishPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== binding.current?.pointer) return;
    const end = lastPointer.current;
    cancelGesture();
    if (end) setElement(end.element);
  }
  function press(event: KeyboardEvent<HTMLButtonElement>, element: SlideElement) {
    if (event.key === 'Escape') {
      cancelGesture();
      setSelectedId(null);
      return;
    }
    if (readOnly) return;
    if ((event.ctrlKey || event.metaKey) && ['c','v'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.key.toLowerCase() === 'c') setCopied(copySlideObject(slide, element));
      else pasteObject();
      return;
    }
    if ((event.key === 'Enter' || event.key === 'F2') && element.kind === 'text') {
      event.preventDefault(); startTextEdit(element.id); return;
    }
    if (event.key === 'Enter' && element.kind === 'image') {
      event.preventDefault();
      setSelectedId(element.id);
      setEditingPicture(element.id);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeElement(element.id);
      return;
    }
    const axes = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    } as const;
    const arrow = axes[event.key as keyof typeof axes];
    if (arrow && !element.positionLocked) {
      event.preventDefault();
      const n = event.shiftKey ? 10 : 1;
      setSelectedId(element.id);
      setElement({ ...element, x: element.x + arrow[0] * n, y: element.y + arrow[1] * n });
    }
  }
  function insertSelected() {
    if (insert === 'image') {
      const asset = assets.find((item) => item.id === assetId);
      if (!asset) return;
      if (replaceId) {
        const target = slide.elements.find(el => el.id === replaceId && el.kind === 'image');
        if (!target || target.kind !== 'image') return;
        const previous = target.edit;
        const geometry = previous && (previous.crop || previous.rotation || previous.flipX || previous.flipY)
          ? { version: 1 as const, crop: previous.crop, rotation: previous.rotation, flipX: previous.flipX, flipY: previous.flipY }
          : undefined;
        setElement({ ...target, assetId, edit: keepCrop ? geometry : undefined, alt: asset.name.slice(0,250) });
        setInsert(null); setReplaceId(null);
      } else {
        const frame = canvasFrame(document.canvas);
        const scale = Math.min(frame.width * .68 / asset.width, frame.height * .64 / asset.height);
        const w = Math.max(36, Math.round(asset.width * scale)), h = Math.max(30, Math.round(asset.height * scale * slideSize.height / frame.height));
        addElement({ ...newBox(w, h), kind: 'image', assetId, alt: asset.name.slice(0,250) });
      }
    } else {
      const source = sources.find((item) => item.id === sourceId);
      if (!source) return;
      const table = officeDataTable(source.body);
      if (!table) {
        setError(t('请选择包含一张数据表的文档或工作表。'));
        return;
      }
      setDesigner({ mode: 'insert', table, source });
    }
  }

  return (
    <section className="presentation-editor" aria-label={t('演示编辑器')} style={{ '--office-slide-ratio': canvasFrame(document.canvas).ratio } as CSSProperties}>
      <div className="office-slide-tools">
        <div className="office-page-navigation">
          <button type="button" className="office-command" aria-label={t('上一张幻灯片')} disabled={slide === document.slides[0]}
            onClick={() => { cancelGesture(); setSelectedId(null); setPageId(document.slides[document.slides.indexOf(slide)-1]!.id); }}><CaretLeft size={16}/></button>
          <OfficeMenu label="幻灯片导航" className="office-page-menu" expanded={pagesOpen} onExpanded={setPagesOpen}
            icon={<span>{document.slides.indexOf(slide)+1} / {document.slides.length}</span>}>
        <nav className="slide-page-strip" aria-label={t('幻灯片列表')}>
          {document.slides.map((item, i) => (
            <button
              type="button"
              key={item.id}
              aria-current={slide.id === item.id ? 'page' : undefined}
              draggable={!readOnly}
              onDragStart={e => { draggedPage.current = item.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain',item.id); }}
              onDragEnd={() => { draggedPage.current = null; }}
              onDragOver={e => { if (!readOnly && draggedPage.current) e.preventDefault(); }}
              onDrop={e => {
                e.preventDefault(); const id = draggedPage.current; draggedPage.current = null;
                const from = document.slides.find(page => page.id === id);
                if (!readOnly && from && from.id !== item.id) {
                  const slides = document.slides.filter(page => page.id !== from.id);
                  slides.splice(i, 0, from); commit({ ...document, slides });
                }
              }}
              onClick={() => {
                cancelGesture();
                setPageId(item.id); setPagesOpen(false);
                setSelectedId(null);
              }}
            >
              <span>{i + 1}</span>
              {item.name || t('幻灯片')}
            </button>
          ))}
        </nav>
          </OfficeMenu>
          <button type="button" className="office-command" aria-label={t('下一张幻灯片')} disabled={slide === document.slides.at(-1)}
            onClick={() => { cancelGesture(); setSelectedId(null); setPageId(document.slides[document.slides.indexOf(slide)+1]!.id); }}><CaretRight size={16}/></button>
        </div>

      {!readOnly && (
        <div className="office-toolbar" role="group" aria-label={t('演示排版工具')}>
          <button type="button" onClick={() => addPage()}>
            <Plus size={17} />
            {t('添加幻灯片')}
          </button>
          <button
            type="button"
            title={t('插入文字')}
            onClick={() =>
              addElement({
                ...newBox(580, 120),
                kind: 'text',
                text: t('文字'),
                color: '#253C37',
                font: documentFonts[0],
                size: 32,
                bold: false,
                align: 'left',
              })
            }
          >
            <TextT size={17} />
            <span className="sr-only">{t('插入文字')}</span>
          </button>
          <button
            type="button"
            title={t('插入形状')}
            onClick={() =>
              addElement({
                ...newBox(360, 220),
                kind: 'shape',
                shape: 'rectangle',
                color: '#438E83',
              })
            }
          >
            <SquaresFour size={17} />
            <span className="sr-only">{t('插入形状')}</span>
          </button>
          <button
            type="button"
            title={t('项目图片')}
            aria-expanded={insert === 'image'}
            onClick={() => { setReplaceId(null); setInsert(insert === 'image' ? null : 'image'); }}
          >
            <Image size={17} />
            <span className="sr-only">{t('项目图片')}</span>
          </button>
          <button
            type="button"
            title={t('插入图表')}
            aria-expanded={insert === 'chart'}
            onClick={() => setInsert(insert === 'chart' ? null : 'chart')}
          >
            <ChartLine size={17} />
            <span className="sr-only">{t('插入图表')}</span>
          </button>
          <button
            type="button"
            aria-label={t('撤销')}
            onClick={() => stepHistory('undo')}
            disabled={!undoStack.current.length}
          >
            <ArrowCounterClockwise size={17} />
          </button>
          <button
            type="button"
            aria-label={t('重做')}
            onClick={() => stepHistory('redo')}
            disabled={!redoStack.current.length}
          >
            <ArrowClockwise size={17} />
          </button>
          <button type="button" onClick={() => setShow(true)}><Play size={17}/>{t('放映')}</button>
          <button type="button" disabled={!slide.elements.length} onClick={() => setMotionOpen(true)}><FilmStrip size={17}/>{t('动画窗格')}</button>
          {copied && <button type="button" onClick={() => pasteObject()}>{t('粘贴对象')}</button>}
          <button type="button" onClick={()=>setSiteOpen(true)}>{t('网页设计')}</button>
          <PageDownload slide={slide} canvas={document.canvas}/>
          {slide.elements.length > 0 && (
            <select
              className="slide-layers"
              aria-label={t('画布图层')}
              value={selected?.id ?? ''}
              onChange={(event) => setSelectedId(event.target.value || null)}
            >
              <option value="">{t('画布图层')}</option>
              {slide.elements
                .map((item, index) => (
                  <option key={item.id} value={item.id}>
                    {index + 1} · {objectLabel(item).replace(/\s+/g, ' ')}
                  </option>
                ))
                .reverse()}
            </select>
          )}
        </div>
      )}
      {readOnly && <button type="button" className="text-button" onClick={() => setShow(true)}><Play size={16}/>{t('放映')}</button>}
      {!readOnly && <OfficeMenu label="页面与对象属性" className="office-properties-menu" expanded={propertiesOpen} onExpanded={setPropertiesOpen}
        icon={<SlidersHorizontal size={19}/>}>
      {!readOnly &&
        (selected ? (
          <div className="slide-inspector">
            <details className="slide-more slide-arrangement"><summary>{t('对齐与分布')}</summary>
            <div className="slide-arrange" role="toolbar" aria-label={t('排列')}>
              <span>{t(arrangeIds.length > 1 ? '对齐所选 {v0} 个对象' : '对齐到幻灯片', { v0: arrangeIds.length })}</span>
              {(
                [
                  ['left', '左对齐', AlignLeft],
                  ['center', '水平居中', AlignCenterHorizontal],
                  ['right', '右对齐', AlignRight],
                  ['top', '顶端对齐', AlignTop],
                  ['middle', '垂直居中', AlignCenterVertical],
                  ['bottom', '底端对齐', AlignBottom],
                ] as [AlignMode, string, typeof AlignLeft][]
              ).map(([mode, label, Icon]) => (
                <button key={mode} type="button" aria-label={t(label)} title={t(label)} onClick={() => arrange(alignElements(slide.elements, arrangeIds, mode))}>
                  <Icon size={17} />
                </button>
              ))}
              <button type="button" aria-label={t('横向等距分布')} title={t('横向等距分布')} disabled={arrangeIds.length < 3}
                onClick={() => arrange(distributeElements(slide.elements, arrangeIds, 'horizontal'))}>
                <ArrowsOutLineHorizontal size={17} />
              </button>
              <button type="button" aria-label={t('纵向等距分布')} title={t('纵向等距分布')} disabled={arrangeIds.length < 3}
                onClick={() => arrange(distributeElements(slide.elements, arrangeIds, 'vertical'))}>
                <ArrowsOutLineVertical size={17} />
              </button>
              <button type="button" className="text-button" disabled={arrangeIds.length < 2}
                onClick={() => arrange(matchSize(slide.elements, arrangeIds, 'width'))}>{t('统一宽度')}</button>
              <button type="button" className="text-button" disabled={arrangeIds.length < 2}
                onClick={() => arrange(matchSize(slide.elements, arrangeIds, 'height'))}>{t('统一高度')}</button>
            </div></details>
            {selected.kind === 'text' && (
              <>
                <label className="slide-object-text">
                  {t('文字')}
                  <textarea
                    aria-label={t('幻灯片文字')}
                    value={selected.text}
                    rows={2}
                    maxLength={5000}
                    onChange={(e) => setElement({ ...selected, text: e.target.value })}
                  />
                </label>
                <label>
                  {t('字体')}
                  <select
                    value={selected.font}
                    onChange={(e) =>
                      setElement({ ...selected, font: documentFonts[e.target.selectedIndex]! })
                    }
                  >
                    {documentFonts.map((font) => (
                      <option key={font}>{font}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('字号')}
                  <input
                    type="number"
                    min={8}
                    max={106}
                    value={selected.size}
                    onChange={(e) => {
                      const n = e.target.valueAsNumber;
                      if (n >= 8 && n <= 106) setElement({ ...selected, size: Math.round(n) });
                    }}
                  />
                </label>
                <label>
                  {t('粗体')}
                  <input
                    type="checkbox"
                    checked={selected.bold}
                    onChange={(e) => setElement({ ...selected, bold: e.target.checked })}
                  />
                </label>
                <label>
                  {t('对齐')}
                  <select
                    value={selected.align}
                    onChange={(e) =>
                      setElement({
                        ...selected,
                        align: (['left', 'center', 'right'] as const)[e.target.selectedIndex]!,
                      })
                    }
                  >
                    <option value="left">{t('左对齐')}</option>
                    <option value="center">{t('居中对齐')}</option>
                    <option value="right">{t('右对齐')}</option>
                  </select>
                </label>
              </>
            )}
            {selected.kind === 'shape' && (
              <label>
                {t('形状')}
                <select
                  value={selected.shape}
                  onChange={(e) =>
                    setElement({
                      ...selected,
                      shape: e.target.selectedIndex ? 'ellipse' : 'rectangle',
                    })
                  }
                >
                  <option value="rectangle">{t('矩形')}</option>
                  <option value="ellipse">{t('椭圆')}</option>
                </select>
              </label>
            )}
            {selected.kind === 'image' && <><label>{t('替代文字')}<input maxLength={250} value={selected.alt}
              onChange={event => setElement({ ...selected, alt: event.target.value })}/></label>
              <button type="button" className="button button-secondary" onClick={() => setEditingPicture(selected.id)}>{t('原位修图')}</button>
              {pictures.length>1 && !readOnly && <button type="button" className="text-button" onClick={()=>setPhotoMatch({key:photoKey,reference:slide.id+'/'+selected.id})}>{t('组照匹配')}</button>}
              <button type="button" className="text-button" onClick={() => { setReplaceId(selected.id); setKeepCrop(true); setInsert('image'); setAssetId(''); }}>{t('替换图片并保留位置')}</button></>}
            {selected.kind === 'chart' && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setDesigner({ mode: 'edit', elementId: selected.id, chart: selected.chart })}
              >
                {t('编辑图表')}
              </button>
            )}
            {(selected.kind === 'text' || selected.kind === 'shape') && (
              <label>
                {t('颜色')}
                <input
                  type="color"
                  value={selected.color}
                  onChange={(e) => setElement({ ...selected, color: e.target.value })}
                />
              </label>
            )}
            <details className="slide-more slide-geometry"><summary>{t('位置与图层')}</summary><div className="slide-detail-row">
            <label className="slide-check"><input type="checkbox" checked={!!selected.positionLocked}
              onChange={e => setElement({ ...selected, positionLocked: e.target.checked || undefined })}/><LockSimple size={15}/>{t('锁定位置')}</label>
            {(
              [
                ['x', 'X'],
                ['y', 'Y'],
                ['width', '宽度'],
                ['height', '高度'],
                ['rotation', '旋转'],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {t(label)}
                <input
                  aria-label={t(label)}
                  type="number"
                  disabled={!!selected.positionLocked}
                  value={selected[key]}
                  onChange={(e) => {
                    if (Number.isFinite(e.target.valueAsNumber))
                      setElement({ ...selected, [key]: e.target.valueAsNumber });
                  }}
                />
              </label>
            ))}
            <button type="button" className="text-button" onClick={() => moveElement(1)}>
              {t('上移一层')}
            </button>
            <button type="button" className="text-button" onClick={() => moveElement(-1)}>
              {t('下移一层')}
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => pasteObject(copySlideObject(slide, selected), true)}
            >
              {t('复制元素')}
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => removeElement(selected.id)}
            >
              {t('删除元素')}
            </button>
            <button type="button" className="text-button" onClick={() => setCopied(copySlideObject(slide, selected))}>{t('跨页复制')}</button>
            </div></details>
          </div>
        ) : (
          <div className="slide-inspector">
            <label>
              {t('页面名称')}
              <input
                maxLength={120}
                value={slide.name}
                onChange={(e) => updateSlide({ ...slide, name: e.target.value })}
              />
            </label>
            <label>
              {t('页面背景')}
              <input
                type="color"
                value={slide.background}
                onChange={(e) => updateSlide({ ...slide, background: e.target.value })}
              />
            </label>
            <label>{t('画布比例')}<select value={document.canvas ?? 'wide'} onChange={event =>
              commit({ ...document, canvas: event.target.value as keyof typeof canvasFormats })}>
              {(Object.keys(canvasFormats) as (keyof typeof canvasFormats)[]).map(key => <option key={key} value={key}>{t(canvasNames[key])}</option>)}
            </select></label>
            <details className="slide-more"><summary>{t('放映与页面设置')}</summary><div className="slide-detail-row">
            <label>{t('页面切换')}<select aria-label={t('页面切换')} value={slide.transition ?? ''} onChange={e => updateSlide({ ...slide, transition: e.target.value as PresentationSlide['transition'] || undefined })}>
              {([['','无'],['fade','淡化'],['black','经黑淡化'],['wipe','擦除'],['push','推进']] as const).map(([key,label]) => <option key={key} value={key}>{t(label)}</option>)}
            </select></label>
            {slide.transition && <label>{t('切换速度')}<select aria-label={t('切换速度')} value={slide.transitionSpeed ?? 'med'} onChange={e => updateSlide({ ...slide, transitionSpeed: e.target.value as PresentationSlide['transitionSpeed'] })}>
              {([['fast','快'],['med','中'],['slow','慢']] as const).map(([key,label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>}
            <label className="slide-check"><input type="checkbox" checked={!!slide.advanceMs} onChange={e => updateSlide({ ...slide, advanceMs: e.target.checked ? 5000 : undefined })}/>{t('自动换页')}</label>
            {slide.advanceMs !== undefined && <TimeField key={slide.id + ':' + slide.advanceMs} label="停留秒数" value={slide.advanceMs} min={100} max={3600000}
              onApply={advanceMs => updateSlide({ ...slide, advanceMs })}/>}
            <label>{t('演讲者备注')}<textarea aria-label={t('演讲者备注')} value={slide.notes ?? ''} maxLength={4000}
              onChange={event => updateSlide({ ...slide, notes: event.target.value })}/></label>
            <label><input type="checkbox" checked={!!slide.hidden}
              disabled={!slide.hidden && !document.slides.some(page => page.id !== slide.id && !page.hidden)}
              onChange={event => updateSlide({ ...slide, hidden: event.target.checked })}/>{t('对观众隐藏此页')}</label>
            <button type="button" className="text-button" onClick={() => addPage(true)}>
              {t('复制当前页')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={document.slides[0] === slide}
              onClick={() => movePage(-1)}
            >
              {t('前移当前页')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={document.slides.at(-1) === slide}
              onClick={() => movePage(1)}
            >
              {t('后移当前页')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={!document.slides.some(page => page.id !== slide.id && !page.hidden)}
              onClick={removePage}
            >
              {t('删除当前页')}
            </button></div></details>
          </div>
        ))}
      </OfficeMenu>}
      </div>
      {show && <SlideShow deck={document} initialId={slide.id} author onTimings={readOnly ? undefined : times => commit({
        ...document, slides: document.slides.map(page => times.has(page.id) ? { ...page, advanceMs: times.get(page.id)! } : page),
      })} close={() => setShow(false)}/>}
      {motionOpen && !readOnly && <SlideMotionPanel slide={slide} selected={selected?.id} update={updateSlide} close={() => setMotionOpen(false)}/>}
      {insert && !readOnly && (
        <div className="slide-insert">
          {insert === 'image' ? (
            <><select
              aria-label={t('选择项目图片')}
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
            >
              <option value="">{t(resourceLoading ? '读取中' : '选择项目图片')}</option>
              {assets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {replaceId && <label className="inline-actions"><input type="checkbox" checked={keepCrop}
              onChange={event => setKeepCrop(event.target.checked)} />{t('保留原裁剪与方向')}</label>}
            <OfficeImageImport key={projectId} projectId={projectId} onReady={asset => {
              addAsset(asset); setAssetId(asset.id);
            }}/></>
          ) : (
            <>
              <select
                aria-label={t('选择数据文档')}
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
              >
                <option value="">{t('选择数据文档')}</option>
                {sources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </>
          )}
          <button
            className="button button-secondary"
            type="button"
            disabled={insert === 'image' ? !assetId : !sourceId}
            onClick={insertSelected}
          >
            {t(insert === 'chart' ? '设计图表' : replaceId ? '替换此图' : '插入')}
          </button>
        </div>
      )}
      <div className="slide-workspace">

        <div
          className="slide-canvas"
          ref={stage}
          aria-label={t('幻灯片画布')}
          style={{ backgroundColor: slide.background, aspectRatio: canvasFrame(document.canvas).ratio }}
          onPointerDown={(e) => {
            if (e.target === stage.current) setSelectedId(null);
          }}
          onPointerMove={movePointer}
          onPointerUp={finishPointer}
          onPointerCancel={cancelGesture}
          onLostPointerCapture={cancelGesture}
        >
          {slide.elements.map((original) => {
            const element = preview?.element.id === original.id ? preview.element : original;
            const active = selectedId === element.id || group.includes(element.id);
            const name = objectLabel(element);
            return (
              <div
                key={element.id}
                className="slide-object"
                style={slidePosition(element)}
                data-selected={active}
              >
                {editingText === element.id && element.kind === 'text' && !readOnly ?
                  <textarea className="slide-inline-text" aria-label={t('在幻灯片上编辑文字')} autoFocus maxLength={5000}
                    value={element.text} style={slideTextStyle(element)}
                    onFocus={event => event.currentTarget.setSelectionRange(element.text.length, element.text.length)}
                    onChange={event => typeOnSlide(element, event.target.value)} onBlur={() => setEditingText(null)}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
                        event.preventDefault();
                        const holder = event.currentTarget.parentElement;
                        setEditingText(null);
                        requestAnimationFrame(() => holder?.querySelector<HTMLButtonElement>('.slide-select-object')?.focus());
                      }
                    }}/> :
                <button
                  type="button"
                  className="slide-select-object"
                  aria-label={name}
                  aria-pressed={active}
                  onClick={(event) => {
                    if (!(event.shiftKey || event.metaKey || event.ctrlKey)) setSelectedId(element.id);
                  }}
                  onDoubleClick={() => {
                    if (readOnly) return;
                    setSelectedId(element.id);
                    if (element.kind === 'image') setEditingPicture(element.id);
                    else if (element.kind === 'text') startTextEdit(element.id);
                    else setPropertiesOpen(true);
                  }}
                  onKeyDown={(event) => press(event, element)}
                  onPointerDown={(event) => startGesture(event, original, 'move')}
                >
                  <SlideContent element={element} />
                </button>}
                {editingText !== element.id && selectedId === element.id && group.length < 2 && !element.positionLocked && !readOnly && (
                  <button
                    type="button"
                    className="slide-resize"
                    aria-label={t('拖动调整大小')}
                    onPointerDown={(event) => startGesture(event, original, 'resize')}
                  />
                )}
              </div>
            );
          })}
          {preview?.x !== undefined && (
            <div
              className="slide-guide vertical"
              style={{ left: percent(preview.x, slideSize.width) }}
            />
          )}
          {preview?.y !== undefined && (
            <div
              className="slide-guide horizontal"
              style={{ top: percent(preview.y, slideSize.height) }}
            />
          )}
        </div>
      </div>

      {photoMatch && !readOnly && photoMatch.key===photoKey && <PhotoMatchDialog items={pictures} initial={photoMatch.reference} close={()=>setPhotoMatch(null)} apply={grades=>commit({...document,slides:document.slides.map(page=>({...page,elements:page.elements.map(p=>{
        const grade=grades.get(page.id+'/'+p.id);return p.kind==='image'&&grade?{...p,edit:{...p.edit,version:1,colorMatch:grade}}:p;
      })}))})}/>}
      {siteOpen && !readOnly && <SiteSettings deck={document} page={slide} title={title} onSave={commit} onClose={()=>setSiteOpen(false)}/>}
      {editingPicture && selected?.id === editingPicture && selected.kind === 'image' && !readOnly &&
        <PlacedPhotoDialog key={selected.id} picture={selected} onClose={() => setEditingPicture(null)} onApply={edit => {
          setElement({ ...selected, edit }); setEditingPicture(null);
        }}/>}
      {error && <p role="alert">{error}</p>}
      {designer && (
        <Suspense fallback={null}>
          <ChartDesigner
            table={designer.mode === 'insert' ? designer.table : snapshotTable(designer.chart)}
            initial={
              designer.mode === 'insert'
                ? { title: designer.source.title.slice(0, 120) || t('图表'), kind: 'bar' }
                : designer.chart
            }
            source={
              designer.mode === 'insert'
                ? { documentId: designer.source.id, version: designer.source.version }
                : designer.chart.source
            }
            confirmLabel={designer.mode === 'insert' ? '插入到幻灯片' : '保存图表'}
            onCancel={() => setDesigner(null)}
            onConfirm={(chart) => {
              if (designer.mode === 'insert') addElement({ ...newBox(850, 478), kind: 'chart', chart });
              else {
                const element = slide.elements.find((item) => item.id === designer.elementId);
                if (element?.kind === 'chart') setElement({ ...element, chart });
              }
              setDesigner(null);
            }}
          />
        </Suspense>
      )}
    </section>
  );
}
