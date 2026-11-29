import { useMemo, useState } from 'react';
import { Modal } from '../components/Ui';
import { t } from '../i18n';
import type { DocumentFormat } from '@ai-xiutu/contracts';
import type { ProjectDocument } from '../lib/types';
import { matchSampleFormat } from './sample-format';
export function SampleFormatDialog({
  body,
  format,
  sources,
  onApply,
  onClose,
}: {
  body: string;
  format: DocumentFormat | null | undefined;
  sources: ProjectDocument[];
  onApply: (format: DocumentFormat) => boolean;
  onClose: () => void;
}) {
  const sourcesWithFormat = sources.filter(
    (s) => s.formatting?.layout || s.formatting?.paragraphs.length,
  );
  const [id, setId] = useState(''),
    source = sourcesWithFormat.find((s) => s.id === id);
  const applied = useMemo(
    () =>
      source?.formatting ? matchSampleFormat(body, format, source.body, source.formatting) : null,
    [body, format, source],
  );
  return (
    <Modal title={t('套用样稿排版')} onClose={onClose} className="studio-dialog">
      <div className="form-stack">
        <label className="field">
          {t('样稿文档')}
          <select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">{t('选择项目文档')}</option>
            {sourcesWithFormat.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · V{s.version}
              </option>
            ))}
          </select>
        </label>
        {!sourcesWithFormat.length && (
          <p className="control-note">{t('项目中还没有带排版的样稿。')}</p>
        )}
        {applied && (
          <>
            <p>
              {t('将套用相同段落类型的格式，共 {v0} 段。', { v0: applied.lines })}
              {applied.layout && ' ' + t('包含全文字体与行距。')}
            </p>
            {applied.examples.length > 0 && (
              <ul>
                {applied.examples.map((v, i) => (
                  <li key={i}>{v}</li>
                ))}
              </ul>
            )}
          </>
        )}
        {source && !applied && (
          <p role="status">{t('此样稿没有可套用的段落格式，或内容超过排版容量。')}</p>
        )}
        <button
          type="button"
          className="button button-primary"
          disabled={!applied || (!applied.lines && !applied.layout)}
          onClick={() => {
            if (applied && onApply(applied.format)) onClose();
          }}
        >
          {t('应用到当前文档')}
        </button>
      </div>
    </Modal>
  );
}
