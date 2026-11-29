import { writePresentation } from '@ai-xiutu/contracts';
import { emptyProjectSheet } from '@ai-xiutu/contracts/office-data';
import { t } from '../i18n';
import { blankPresentation } from './presentation-model';

export const workLabels = {
  document: '文档',
  presentation: '演示',
  sheet: '工作表',
  poster: '海报',
  webpage: '网页设计',
  meeting: '会议笔记',
  brief: '项目简报',
  files: '打开文件',
} as const;
export type WorkKind = keyof typeof workLabels;
export type WorkIntent = { id: number; kind: WorkKind; projectId: string; actorId: string };

export function blankWork(kind: Exclude<WorkKind, 'files'>) {
  if (kind === 'sheet')
    return { title: t('未命名工作表'), body: emptyProjectSheet([t('名称'), t('数值'), t('结果')]) };
  if (kind === 'presentation' || kind === 'poster' || kind === 'webpage') {
    const title = t(
      kind === 'poster' ? '未命名海报' : kind === 'webpage' ? '未命名网页' : '未命名演示',
    );
    const deck = blankPresentation(kind === 'poster' ? t('海报') : t('幻灯片') + ' 1');
    if (kind === 'poster') deck.canvas = 'portrait';
    if (kind === 'webpage') {
      deck.site = {
        layout: 'article',
        accent: '#215c53',
        background: '#ffffff',
        width: 1056,
        font: 'Aptos',
        navigation: true,
      };
      deck.slides[0]!.name = t('首页');
    }
    return { title, body: writePresentation(deck)! };
  }
  if (kind === 'document') return { title: t('未命名文档'), body: '' };
  const headings =
    kind === 'meeting' ? ['讨论事项', '结论', '待办'] : ['主要结论', '数据与配图', '后续行动'];
  return {
    title: t(workLabels[kind]),
    body: headings.map((h) => '## ' + t(h) + '\n\n').join('\n'),
  };
}
