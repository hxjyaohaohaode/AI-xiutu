import { useEffect, useRef, useState } from 'react';
import type { CanvasFormat, PresentationSlide } from '@ai-xiutu/contracts';
import { ChoiceSelect } from '../components/ChoiceSelect';
import { downloadBlob, errorMessage } from '../lib/api';
import { t } from '../i18n';
export function PageDownload({
  slide,
  canvas,
}: {
  slide: PresentationSlide;
  canvas?: CanvasFormat;
}) {
  const ticket = useRef(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setBusy(false);
    setError('');
    return () => {
      ticket.current++;
    };
  }, [slide, canvas]);
  async function run(type: 'svg' | 'png') {
    const id = ++ticket.current;
    setBusy(true);
    setError('');
    try {
      const { pageImage } = await import('./artboard-export');
      const blob = await pageImage(slide, canvas, type);
      const name = (slide.name || t('画布'))
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
        .slice(0, 72);
      if (id === ticket.current) downloadBlob(blob, name + '.' + type);
    } catch (e) {
      if (id === ticket.current) setError(errorMessage(e));
    } finally {
      if (id === ticket.current) setBusy(false);
    }
  }
  return (
    <>
      <ChoiceSelect<'' | 'svg' | 'png'>
        size="compact"
        value=""
        ariaLabel={t('下载当前页')}
        placeholder={t(busy ? '正在导出' : '下载当前页')}
        disabled={busy}
        options={[
          { value: 'png', label: 'PNG' },
          { value: 'svg', label: 'SVG' },
        ]}
        onValueChange={(value) => {
          if (value) void run(value);
        }}
      />
      {error && (
        <span role="alert" className="control-note">
          {t(error)}
        </span>
      )}
    </>
  );
}
