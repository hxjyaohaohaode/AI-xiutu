import { useState } from 'react';
import './create-work.css';
import {
  FileText,
  PresentationChart,
  Table,
  ImageSquare,
  NotePencil,
  NewspaperClipping,
  FolderOpen,
  CaretDown,
  MapPin,
  Browsers,
} from '@phosphor-icons/react';
import { ChoiceSelect } from '../components/ChoiceSelect';
import { Modal } from '../components/Ui';
import { t } from '../i18n';
import type { Project } from '../lib/types';
import { workLabels, type WorkKind } from '../project-files/create-work';
import { StudioGlyph } from '../components/StudioGlyph';

const icons = {
  document: FileText,
  presentation: PresentationChart,
  sheet: Table,
  poster: ImageSquare,
  webpage: Browsers,
  meeting: NotePencil,
  brief: NewspaperClipping,
  files: FolderOpen,
};

export function CreateWorkDialog({
  project,
  onOffice,
  onPhoto,
  onDraw,
  onAI,
  onCollage,
  onTimeline,
  onCall,
  onClose,
}: {
  project: Project | null;
  onOffice: (kind: WorkKind, projectId: string | null) => void;
  onPhoto: () => void;
  onDraw: () => void;
  onAI: () => void;
  onCollage: () => void;
  onTimeline: () => void;
  onCall?: () => void;
  onClose: () => void;
}) {
  const [destination, setDestination] = useState(project?.id ?? '');
  const [more, setMore] = useState(false);
  const office = (kind: WorkKind) => {
    const Icon = icons[kind];
    return (
      <button
        key={kind}
        type="button"
        data-new-kind={kind}
        onClick={() => onOffice(kind, destination || null)}
      >
        <Icon size={20} aria-hidden />
        {t(workLabels[kind])}
      </button>
    );
  };
  return (
    <Modal title={t('新建作品')} className="studio-dialog create-work-dialog" onClose={onClose}>
      <div className="work-create-grid" aria-label={t('新建作品')}>
        {office('document')}
        {office('presentation')}
        {office('sheet')}
        <button type="button" onClick={onPhoto}>
          <StudioGlyph name="import" size={20} />
          {t('打开照片')}
        </button>
        {office('poster')}
        {office('webpage')}
      </div>
      <button
        className="work-create-disclosure"
        type="button"
        aria-expanded={more}
        aria-controls="work-create-other"
        onClick={() => setMore(!more)}
      >
        {t('更多创作工具')}
        <CaretDown size={15} aria-hidden />
      </button>
      <div id="work-create-other" className="work-create-grid" hidden={!more}>
        {office('meeting')}
        {office('brief')}
        {office('files')}
        {(
          [
            ['paint', '绘制草图', onDraw],
            ['ai', 'AI 助手', onAI],
            ['collage', '拼图', onCollage],
            ['voice', '音视频剪辑', onTimeline],
          ] as const
        ).map(([icon, label, run]) => (
          <button key={icon} type="button" onClick={run}>
            <StudioGlyph name={icon} size={20} />
            {t(label)}
          </button>
        ))}
        {onCall && (
          <button type="button" onClick={onCall}>
            <StudioGlyph name="voice" size={20} />
            {t('通话')}
          </button>
        )}
      </div>
      <div className="work-create-location">
        <MapPin size={16} aria-hidden />
        {project ? (
          <ChoiceSelect<string>
            ariaLabel={t('文档与画布保存位置')}
            value={destination || 'personal'}
            onValueChange={(value) => setDestination(value === 'personal' ? '' : value)}
            options={[
              { value: 'personal', label: t('个人空间 · 私人草稿') },
              { value: project.id, label: project.title + ' · ' + t('沿用项目权限') },
            ]}
          />
        ) : (
          <span aria-label={t('文档与画布保存位置')}>{t('个人空间 · 私人草稿')}</span>
        )}
      </div>
    </Modal>
  );
}
