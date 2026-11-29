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
  return (
    <Modal title={t('新建作品')} className="studio-dialog" onClose={onClose}>
      <ChoiceSelect<string>
        label={t('文档与画布保存位置')}
        ariaLabel={t('文档与画布保存位置')}
        value={destination || 'personal'}
        onValueChange={(value) => setDestination(value === 'personal' ? '' : value)}
        options={[
          { value: 'personal', label: t('个人空间 · 私人草稿') },
          ...(project
            ? [{ value: project.id, label: project.title + ' · ' + t('沿用项目权限') }]
            : []),
        ]}
      />
      <div className="work-create-grid">
        {(Object.entries(workLabels) as [WorkKind, string][]).map(([kind, label]) => {
          const Icon = icons[kind];
          return (
            <button
              key={kind}
              type="button"
              className="button button-secondary"
              data-new-kind={kind}
              onClick={() => onOffice(kind, destination || null)}
            >
              <Icon size={17} />
              {t(label)}
            </button>
          );
        })}
      </div>
      <div className="work-create-grid" aria-label={t('图像创作')}>
        {(
          [
            ['import', '打开照片', onPhoto],
            ['paint', '绘制草图', onDraw],
            ['ai', 'AI 助手', onAI],
            ['collage', '拼图', onCollage],
            ['voice', '音视频剪辑', onTimeline],
          ] as const
        ).map(([icon, label, run]) => (
          <button key={icon} type="button" className="text-button" onClick={run}>
            <StudioGlyph name={icon} size={17} />
            {t(label)}
          </button>
        ))}
        {onCall && <button type="button" className="text-button" onClick={onCall}><StudioGlyph name="voice" size={17}/>{t('通话')}</button>}
      </div>
    </Modal>
  );
}
