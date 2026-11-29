import {
  readOfficeBlock,
  readPresentation,
  writeOfficeBlock,
  writePresentation,
} from '@ai-xiutu/contracts';
import { api } from '../lib/api';
import type { Asset } from '../lib/types';
import type { DocumentDraft } from './convert';

export async function materializeOfficeDraft(
  draft: DocumentDraft,
  projectId: string,
  signal: AbortSignal,
) {
  const pictures = draft.embeddedPictures ?? [];
  if (!pictures.length) return draft;
  const deck = readPresentation(draft.body);
  const { limits } = await api<{ limits: { maxPixels: number; maxUploadBytes: number } }>(
    '/public-config',
    { signal },
  );
  if (
    pictures.some(
      (p) => p.file.size > limits.maxUploadBytes || p.width * p.height > limits.maxPixels,
    )
  )
    throw new Error('内嵌图片超出当前项目的上传限制，请先在原稿中压缩图片。');
  const assets = new Map<string, string>();
  for (const picture of pictures) {
    signal.throwIfAborted();
    const form = new FormData();
    form.set('file', picture.file, picture.name);
    const { asset } = await api<{ asset: Asset }>(
      '/projects/' + projectId + '/assets?source=office-import',
      { method: 'POST', body: form, signal },
    );
    if (asset?.projectId !== projectId || !asset.id) throw new Error('项目图片保存回执无效。');
    assets.set(picture.id, asset.id);
  }
  signal.throwIfAborted();
  if (!deck) {
    const body = draft.body
      .split('\n')
      .map((line) => {
        const block = readOfficeBlock(line);
        if (block?.kind !== 'image') return line;
        const assetId = assets.get(block.assetId);
        return assetId ? writeOfficeBlock({ ...block, assetId }) : line;
      })
      .join('\n');
    return { ...draft, body };
  }
  for (const slide of deck.slides) {
    for (const element of slide.elements) {
      if (element.kind !== 'image') continue;
      const assetId = assets.get(element.assetId);
      if (!assetId) throw new Error('项目图片保存回执无效。');
      element.assetId = assetId;
    }
  }
  const body = writePresentation(deck);
  if (!body) throw new Error('演示文稿内容超出可编辑范围。');
  return { ...draft, body };
}
