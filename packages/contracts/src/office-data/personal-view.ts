import { z } from 'zod';

const column = z.number().int().min(0).max(255);
export const personalSheetViewSchema = z
  .object({
    mode: z.enum(['grid', 'records', 'board', 'calendar', 'gantt']),
    group: column,
    sort: column,
    order: z.enum(['source', 'asc', 'desc']),
    query: z.string().max(140),
    startColumn: column.optional(),
    endColumn: column.optional(),
    taskColumn: column.optional(),
    dependencyColumn: z.number().int().min(-1).max(255).optional(),
  })
  .strict();
export type PersonalSheetView = z.infer<typeof personalSheetViewSchema>;
export function sheetViewFits(view: PersonalSheetView, width: number) {
  return [
    view.group,
    view.sort,
    view.startColumn,
    view.endColumn,
    view.taskColumn,
    view.dependencyColumn,
  ].every((c) => c === undefined || c < width);
}
