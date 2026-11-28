import { defaultLayout, documentFormatSchema, formatMatchesBody, withDocumentLayout, type DocumentFormat } from '@ai-xiutu/contracts';
import type { DocumentDraft } from './convert';
import { LIMITS } from './kinds';

export function appendDocumentDraft(current: { body: string; formatting?: DocumentFormat | null }, source: DocumentDraft) {
  if (!source.body.trim()) return null;
  const prefix = (current.body ? `${current.body}\n\n` : '') + `## ${source.title.replace(/\s+/g, ' ').trim()}\n`;
  const body = prefix + source.body;
  if (body.length > LIMITS.textChars) return null;
  const offset = prefix.split(/\r\n?|\n/).length - 1;
  const paragraphs = [...(current.formatting?.paragraphs ?? []), ...(source.formatting?.paragraphs ?? []).map((p) => ({ ...p, line: p.line + offset }))];
  const formatting = withDocumentLayout({ version: 1, paragraphs }, current.formatting?.layout ?? defaultLayout);
  if (formatting && (!documentFormatSchema.safeParse(formatting).success || !formatMatchesBody(body, formatting))) return null;
  return { body, formatting };
}
