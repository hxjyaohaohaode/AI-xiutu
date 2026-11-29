import {
  documentLinkTarget,
  officeBlockPrefix,
  readOfficeBlock,
  readPresentation,
} from '@ai-xiutu/contracts';
import type { ProjectDocument } from '../lib/types';

/** Build from the API's current project-scoped list; a stored pointer grants no read access. */
export function documentBacklinks(documents: readonly ProjectDocument[]) {
  const visible = new Set(documents.map((doc) => doc.id.toLowerCase()));
  const byTarget = new Map<string, ProjectDocument[]>();
  for (const doc of documents) {
    const targets = new Set<string>();
    function add(id?: string) {
      const target = id?.toLowerCase();
      if (target && target !== doc.id.toLowerCase() && visible.has(target)) targets.add(target);
    }
    for (const paragraph of doc.formatting?.paragraphs ?? []) {
      for (const run of paragraph.runs) {
        const link = run.link && documentLinkTarget(run.link);
        if (link && link.kind === 'document') add(link.id);
      }
    }
    const deck = readPresentation(doc.body);
    if (deck) {
      add(deck.source?.documentId);
      for (const slide of deck.slides)
        for (const element of slide.elements)
          if (element.kind === 'chart') add(element.chart.source?.documentId);
    } else if (doc.body.includes(officeBlockPrefix)) {
      for (const line of doc.body.split(/\r\n?|\n/)) {
        const block = readOfficeBlock(line);
        if (block?.kind === 'reference') add(block.documentId);
        if (block?.kind === 'chart') add(block.chart.source?.documentId);
      }
    }
    for (const target of targets) {
      const list = byTarget.get(target);
      if (list) list.push(doc);
      else byTarget.set(target, [doc]);
    }
  }
  return byTarget;
}
