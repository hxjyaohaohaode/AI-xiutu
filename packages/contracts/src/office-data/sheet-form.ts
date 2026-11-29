import { z } from 'zod';

const column = z.number().int().min(0).max(255);
const option = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]+$/);
export const sheetQuestionSchema = z
  .object({
    column,
    type: z.enum(['text', 'number', 'date', 'single', 'multiple']),
    required: z.boolean(),
    label: z.string().trim().max(120).optional(),
    options: z.array(option).min(1).max(40).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    condition: z
      .object({ column, equals: z.string().min(1).max(120) })
      .strict()
      .optional(),
  })
  .strict();
export type SheetQuestion = z.infer<typeof sheetQuestionSchema>;
export const sheetFormSchema = z
  .object({
    id: z.uuid(),
    collecting: z.boolean(),
    once: z.boolean(),
    closesAt: z.iso.datetime().optional(),
    capacity: z.number().int().min(1).max(999).optional(),
    questions: z.array(sheetQuestionSchema).min(1).max(64),
  })
  .strict()
  .superRefine((form, ctx) => {
    const earlier = new Map<number, SheetQuestion>();
    for (const q of form.questions) {
      const choice = q.type === 'single' || q.type === 'multiple';
      const previous = q.condition && earlier.get(q.condition.column);
      if (
        earlier.has(q.column) ||
        (q.condition &&
          (!previous ||
            ((previous.type === 'single' || previous.type === 'multiple') &&
              !previous.options?.includes(q.condition.equals)))) ||
        (choice
          ? !q.options?.length || new Set(q.options).size !== q.options.length
          : q.options !== undefined) ||
        (q.type !== 'number' &&
          q.type !== 'text' &&
          (q.min !== undefined || q.max !== undefined)) ||
        (q.min !== undefined && q.max !== undefined && q.min > q.max) ||
        (q.type === 'text' &&
          [q.min, q.max].some(
            (n) => n !== undefined && (!Number.isInteger(n) || n < 0 || n > 32767),
          ))
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Invalid question, dependency, choices or limits',
          path: ['questions', earlier.size],
        });
      }
      earlier.set(q.column, q);
    }
  });
export type SheetForm = z.infer<typeof sheetFormSchema>;
export type FormAnswers = Record<string, string>;
export function visibleQuestions(form: SheetForm, answers: FormAnswers) {
  const visible = new Map<number, SheetQuestion>();
  for (const q of form.questions) {
    const rule = q.condition;
    if (rule) {
      const parent = visible.get(rule.column);
      const actual = answers[rule.column] ?? '';
      if (
        !parent ||
        (parent.type === 'multiple'
          ? !actual.split('\n').includes(rule.equals)
          : actual !== rule.equals)
      )
        continue;
    }
    visible.set(q.column, q);
  }
  return [...visible.values()];
}

export function formValues(
  form: SheetForm,
  width: number,
  answers: FormAnswers,
): { values: string[] } | { column: number; error: string } {
  const fields = visibleQuestions(form, answers),
    values = Array<string>(width).fill('');
  if (
    form.questions.some((q) => q.column >= width) ||
    Object.keys(answers).some((k) => !fields.some((q) => String(q.column) === k))
  )
    return { column: -1, error: '题目与表单版本不一致' };
  for (const q of fields) {
    const value = answers[q.column] ?? '';
    if (!value.trim()) {
      if (q.required) return { column: q.column, error: '请填写必填项' };
      continue;
    }
    if (value.length > 32767) return { column: q.column, error: '回答超过长度限制' };
    if (q.type === 'number' || q.type === 'text') {
      const n = q.type === 'number' ? Number(value) : Array.from(value).length;
      if (
        (q.type === 'number' &&
          !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) ||
        !Number.isFinite(n) ||
        (q.min !== undefined && n < q.min) ||
        (q.max !== undefined && n > q.max)
      )
        return { column: q.column, error: '回答超出允许范围' };
    }
    if (q.type === 'date') {
      const date = new Date(value + 'T00:00:00Z');
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
      )
        return { column: q.column, error: '请输入有效日期' };
    }
    if (q.type === 'single' || q.type === 'multiple') {
      const selected = q.type === 'single' ? [value] : value.split('\n');
      if (
        new Set(selected).size !== selected.length ||
        selected.some((entry) => !q.options?.includes(entry))
      )
        return { column: q.column, error: '请选择现有选项' };
    }
    values[q.column] = value;
  }
  return values.some((v) => v.trim()) ? { values } : { column: -1, error: '至少填写一项' };
}
