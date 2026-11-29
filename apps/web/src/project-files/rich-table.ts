import type { Node as RichNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { messageBlocks } from '@ai-xiutu/contracts/office-data';
import { t } from '../i18n';

export type TableCellEdit = { raw: string; value: string; column: number; row: number };
type TableState = { decorations: DecorationSet; anchor: number | null };
const tableKey = new PluginKey<TableState>('document-table-cells');

function cellBounds(row: string, column: number) {
  const boundaries = [-1];
  let backslashes = 0;
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === '|' && backslashes % 2 === 0) boundaries.push(i);
    backslashes = char === '\\' ? backslashes + 1 : 0;
  }
  boundaries.push(row.length);
  if (!row.slice(0, boundaries[1]).trim()) boundaries.shift();
  if (!row.slice(boundaries[boundaries.length - 2]! + 1).trim()) boundaries.pop();
  if (column + 1 >= boundaries.length) return null;
  const start = boundaries[column]! + 1,
    end = boundaries[column + 1]!;
  const raw = row.slice(start, end);
  const from = start + raw.length - raw.trimStart().length;
  return { from, to: Math.max(from, start + raw.trimEnd().length) };
}

export function writeTableCell(view: EditorView, target: TableCellEdit, value: string) {
  const anchor = tableKey.getState(view.state)?.anchor;
  if (!view.editable || anchor == null) return false;
  const row = view.state.doc.nodeAt(anchor);
  if (!row || row.type.name !== 'paragraph' || row.textContent !== target.raw) return false;
  if (value === target.value) return true;
  const bounds = cellBounds(target.raw, target.column);
  if (!bounds) return false;
  // Padding makes terminal backslashes literal, including in compact pipe rows.
  const escaped = value
    .trim()
    .replace(/(\\*)\|/g, (_, slashes: string) => slashes + slashes + '\\|');
  const encoded = escaped.endsWith('\\') && target.raw[bounds.to] === '|' ? escaped + ' ' : escaped;
  const tr = view.state.tr.insertText(encoded, anchor + 1 + bounds.from, anchor + 1 + bounds.to);
  view.dispatch(tr);
  return view.state.doc.eq(tr.doc);
}

/** The persisted paragraphs and their marks stay intact. The widget displays the
 * same table as preview and exports, and edits only the selected cell's text. */
export function documentTables(open: (cell: TableCellEdit) => void, readOnly: () => boolean) {
  function decorate(doc: RichNode) {
    const lines: string[] = [],
      offsets: number[] = [];
    doc.forEach((node, offset) => {
      lines.push(node.type.name === 'paragraph' ? node.textContent : '');
      offsets.push(offset);
    });
    if (!lines.some((line) => line.includes('|'))) return DecorationSet.empty;
    const decorations: Decoration[] = [];
    for (const block of messageBlocks(lines.join('\n'), 60)) {
      if (block.kind !== 'table') continue;
      const rows = [block.headers, ...block.rows];
      const raw = lines.slice(block.line, block.line + rows.length + 1);
      const start = offsets[block.line]!;
      for (let n = 0; n < raw.length; n++) {
        const pos = offsets[block.line + n]!;
        decorations.push(
          Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, {
            class: 'doc-table-source',
            'aria-hidden': 'true',
          }),
        );
      }
      decorations.push(
        Decoration.widget(
          start,
          (view, getPos) => {
            const wrapper = document.createElement('div');
            wrapper.className = 'doc-table-scroll';
            wrapper.contentEditable = 'false';
            const table = document.createElement('table');
            const head = table.createTHead(),
              body = table.createTBody();
            rows.forEach((cells, row) => {
              const tr = (row ? body : head).insertRow();
              cells.forEach((value, column) => {
                const td = document.createElement(row ? 'td' : 'th');
                if (!row) td.setAttribute('scope', 'col');
                td.textContent = value;
                if (view.editable) {
                  const button = document.createElement('button');
                  button.type = 'button';
                  button.textContent = value;
                  button.setAttribute(
                    'aria-label',
                    t('编辑单元格 {v0}，{v1}', { v0: row + 1 + ' / ' + (column + 1), v1: value }),
                  );
                  button.addEventListener('click', () => {
                    const position = getPos();
                    if (position === undefined || !view.editable) return;
                    const line = row ? row + 1 : 0;
                    // Use the live node sizes so preceding formatted text does not shift the edit.
                    let offset = position;
                    for (let i = 0; i < line; i++)
                      offset += view.state.doc.nodeAt(offset)!.nodeSize;
                    view.dispatch(view.state.tr.setMeta(tableKey, offset));
                    open({ raw: raw[line]!, value, row, column });
                  });
                  td.replaceChildren(button);
                }
                tr.append(td);
              });
            });
            wrapper.append(table);
            return wrapper;
          },
          {
            side: -1,
            key: JSON.stringify([readOnly(), block.line, raw]),
            stopEvent: () => true,
            ignoreSelection: true,
          },
        ),
      );
    }
    return DecorationSet.create(doc, decorations);
  }
  return new Plugin<TableState>({
    key: tableKey,
    state: {
      init: (_, state) => ({ decorations: decorate(state.doc), anchor: null }),
      apply: (tr, previous) => {
        const set = tr.getMeta(tableKey) as number | undefined;
        const mapped = previous.anchor === null ? null : tr.mapping.mapResult(previous.anchor, 1);
        return {
          decorations:
            tr.docChanged || tr.getMeta('refresh-document-table-view')
              ? decorate(tr.doc)
              : previous.decorations,
          anchor: set ?? (mapped && !mapped.deleted ? mapped.pos : null),
        };
      },
    },
    props: { decorations: (state) => tableKey.getState(state)?.decorations },
  });
}
