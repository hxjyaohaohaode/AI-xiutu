import { useState, useRef } from 'react';
import { ArrowUp, ArrowDown, Plus, Trash } from '@phosphor-icons/react';
import {
  formValues,
  sheetFormSchema,
  visibleQuestions,
  type SheetForm,
  type SheetQuestion,
  type FormAnswers,
} from '@ai-xiutu/contracts/office-data';
import { api, errorMessage } from '../lib/api';
import type { ProjectDocument } from '../lib/types';
import { Modal } from '../components/Ui';
import { t } from '../i18n';

const kinds = {
  text: '文本',
  number: '数字',
  date: '日期',
  single: '单选',
  multiple: '多选',
} as const;
const blankQuestion = (column: number): SheetQuestion => ({
  column,
  type: 'text',
  required: false,
});
export type FormDestination = {
  documentId: string;
  version: number;
  actorId: string;
  saved: (doc: ProjectDocument) => void;
};

export function SheetFormDesigner({
  initial,
  headers,
  save,
  close,
}: {
  initial?: SheetForm;
  headers: string[];
  save: (form: SheetForm) => boolean;
  close: () => void;
}) {
  const [form, set] = useState<SheetForm>(
    () =>
      initial ?? {
        id: crypto.randomUUID(),
        collecting: false,
        once: true,
        questions: headers.slice(0, 64).map((_, i) => blankQuestion(i)),
      },
  );
  const [active, focus] = useState(0),
    [message, setMessage] = useState('');
  const q = form.questions[active]!,
    earlier = form.questions.slice(0, active);
  const other = headers
    .map((label, column) => ({ label, column }))
    .filter((c) => !form.questions.some((item) => item.column === c.column));
  function questions(next: SheetQuestion[], i = active) {
    set({ ...form, questions: next });
    focus(Math.max(0, Math.min(i, next.length - 1)));
    setMessage('');
  }
  function patch(part: Partial<SheetQuestion>) {
    questions(form.questions.map((item, i) => (i === active ? { ...item, ...part } : item)));
  }
  function reorder(offset: number) {
    const next = [...form.questions],
      index = active + offset;
    if (!next[index]) return;
    [next[active], next[index]] = [next[index]!, q];
    questions(next, index);
  }
  const dateValue = form.closesAt
    ? new Date(Date.parse(form.closesAt) - new Date(form.closesAt).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : '';
  return (
    <Modal title={t('设计录入表单')} profile="detail" className="studio-dialog sheet-form-dialog" onClose={close}>
      <div className="form-question-bar">
        <label>
          {t('题目顺序')}
          <select
            aria-label={t('题目顺序')}
            value={active}
            onChange={(e) => focus(Number(e.target.value))}
          >
            {form.questions.map((field, i) => (
              <option key={field.column} value={i}>
                {i + 1} · {field.label || headers[field.column]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="icon-button"
          aria-label={t('上移题目')}
          disabled={!active}
          onClick={() => reorder(-1)}
        >
          <ArrowUp size={16} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('下移题目')}
          disabled={active === form.questions.length - 1}
          onClick={() => reorder(1)}
        >
          <ArrowDown size={16} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('移除题目')}
          disabled={form.questions.length === 1}
          onClick={() => questions(form.questions.filter((_, i) => i !== active))}
        >
          <Trash size={16} />
        </button>
      </div>
      <div className="form-question-fields">
        <label>
          {t('题目名称')}
          <input
            value={q.label ?? headers[q.column] ?? ''}
            maxLength={120}
            onChange={(e) => patch({ label: e.target.value })}
          />
        </label>
        <label>
          {t('写入列')}
          <select
            aria-label={t('写入列')}
            value={q.column}
            onChange={(e) => patch({ column: Number(e.target.value) })}
          >
            {[{ column: q.column, label: headers[q.column] }, ...other].map((c) => (
              <option key={c.column} value={c.column}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('题型')}
          <select
            aria-label={t('题型')}
            value={q.type}
            onChange={(e) => {
              const type = e.target.value as SheetQuestion['type'];
              patch({
                type,
                min: undefined,
                max: undefined,
                options: type === 'single' || type === 'multiple' ? (q.options ?? []) : undefined,
              });
            }}
          >
            {(Object.keys(kinds) as SheetQuestion['type'][]).map((k) => (
              <option key={k} value={k}>
                {t(kinds[k])}
              </option>
            ))}
          </select>
        </label>
        <label className="form-check">
          <input
            type="checkbox"
            checked={q.required}
            onChange={(e) => patch({ required: e.target.checked })}
          />
          {t('必填')}
        </label>
        {(q.type === 'single' || q.type === 'multiple') && (
          <label className="form-wide">
            {t('选项（每行一个）')}
            <textarea
              rows={3}
              value={(q.options ?? []).join('\n')}
              onChange={(e) => patch({ options: e.target.value.split('\n') })}
            />
          </label>
        )}
        {(q.type === 'number' || q.type === 'text') &&
          (['min', 'max'] as const).map((bound) => (
            <label key={bound}>
              {t(
                q.type === 'text'
                  ? bound === 'min'
                    ? '最短字数'
                    : '最长字数'
                  : bound === 'min'
                    ? '最小值'
                    : '最大值',
              )}
              <input
                type="number"
                value={q[bound] ?? ''}
                onChange={(e) =>
                  patch({ [bound]: e.target.value === '' ? undefined : e.target.valueAsNumber })
                }
              />
            </label>
          ))}
        {(earlier.length > 0 || q.condition) && (
          <>
            <label>
              {t('显示条件')}
              <select
                aria-label={t('显示条件')}
                value={q.condition?.column ?? ''}
                onChange={(e) =>
                  patch({
                    condition:
                      e.target.value === ''
                        ? undefined
                        : { column: Number(e.target.value), equals: '' },
                  })
                }
              >
                <option value="">{t('始终显示')}</option>
                {earlier.map((prev) => (
                  <option key={prev.column} value={prev.column}>
                    {prev.label || headers[prev.column]}
                  </option>
                ))}
              </select>
            </label>
            {q.condition && (
              <label>
                {t('前题答案等于')}
                <input
                  value={q.condition.equals}
                  maxLength={120}
                  onChange={(e) =>
                    patch({ condition: { column: q.condition!.column, equals: e.target.value } })
                  }
                />
              </label>
            )}
          </>
        )}
      </div>
      {other.length > 0 && form.questions.length < 64 && (
        <button
          type="button"
          className="text-button"
          onClick={() =>
            questions([...form.questions, blankQuestion(other[0]!.column)], form.questions.length)
          }
        >
          <Plus size={15} />
          {t('添加题目')}
        </button>
      )}
      <details className="form-collection">
        <summary>{t('团队收集设置')}</summary>
        <label className="form-check">
          <input
            type="checkbox"
            checked={form.collecting}
            onChange={(e) => set({ ...form, collecting: e.target.checked })}
          />
          {t('允许本空间成员提交')}
        </label>
        {form.collecting && (
          <>
            <p>{t('回答写入工作表，有表格阅读权限的人可查看。')}</p>
            <label className="form-check">
              <input
                type="checkbox"
                checked={form.once}
                onChange={(e) => set({ ...form, once: e.target.checked })}
              />
              {t('每人限交一次')}
            </label>
            <div className="form-question-fields">
              <label>
                {t('收集上限')}
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={form.capacity ?? ''}
                  onChange={(e) =>
                    set({
                      ...form,
                      capacity: e.target.value === '' ? undefined : e.target.valueAsNumber,
                    })
                  }
                />
              </label>
              <label>
                {t('截止时间')}
                <input
                  type="datetime-local"
                  value={dateValue}
                  onChange={(e) => {
                    const ms = Date.parse(e.target.value);
                    set({
                      ...form,
                      closesAt: Number.isFinite(ms) ? new Date(ms).toISOString() : undefined,
                    });
                  }}
                />
              </label>
            </div>
          </>
        )}
      </details>
      {message && <p role="alert">{message}</p>}
      <button
        type="button"
        className="button button-primary"
        onClick={() => {
          const normalized = {
            ...form,
            questions: form.questions.map((field) => ({
              ...field,
              options: field.options?.map((o) => o.trim()).filter(Boolean),
            })),
          };
          const valid = sheetFormSchema.safeParse(normalized);
          if (!valid.success) {
            setMessage(t('请核对选项、范围和题目顺序。条件只能引用前面的题目。'));
            return;
          }
          if (save(valid.data)) close();
          else setMessage(t('表格内容超过保存范围。'));
        }}
      >
        {t('应用表单设计')}
      </button>
    </Modal>
  );
}

export function SheetResponseFields({
  form,
  headers,
  local,
  destination,
  editable,
}: {
  form: SheetForm;
  headers: string[];
  local: (values: string[]) => boolean;
  destination?: FormDestination;
  editable: boolean;
}) {
  const [answers, setAnswers] = useState<FormAnswers>({}),
    [message, status] = useState('');
  const [sending, setSending] = useState(false),
    busy = useRef(false);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const fields = visibleQuestions(form, answers);
  const canSubmit = form.collecting ? !!destination : editable;
  function answer(col: number, val: string) {
    setAnswers({ ...answers, [col]: val });
    status('');
  }
  async function send() {
    if (!canSubmit || busy.current) return;
    const current = Object.fromEntries(
      fields
        .filter((q) => answers[q.column] !== undefined)
        .map((q) => [q.column, answers[q.column]!]),
    );
    const checked = formValues(form, headers.length, current);
    if ('error' in checked) {
      const bad = fields.find((q) => q.column === checked.column);
      status((bad ? (bad.label || headers[bad.column]) + ' · ' : '') + t(checked.error));
      return;
    }
    if (form.collecting && destination) {
      busy.current = true;
      setSending(true);
      status('');
      try {
        const key = JSON.stringify(current);
        const slot = [
          'xiutu-sheet-response',
          destination.actorId,
          destination.documentId,
          form.id,
        ].join(':');
        if (pending.current?.key !== key) {
          const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
          const digest = Array.from(new Uint8Array(bytes), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join('');
          let id: string = crypto.randomUUID();
          try {
            const saved = JSON.parse(sessionStorage.getItem(slot) ?? 'null');
            if (
              saved?.digest === digest &&
              typeof saved.id === 'string' &&
              /^[a-f0-9-]{36}$/i.test(saved.id)
            )
              id = saved.id;
            sessionStorage.setItem(slot, JSON.stringify({ digest, id }));
          } catch {
            /* Browser storage may be disabled. The current tab still retains the ID. */
          }
          pending.current = { key, id };
        }
        const response = await api<{ document: ProjectDocument }>(
          '/documents/' + destination.documentId + '/form-responses',
          {
            method: 'POST',
            body: JSON.stringify({
              formId: form.id,
              requestId: pending.current.id,
              expectedVersion: destination.version,
              answers: current,
            }),
          },
        );
        destination.saved(response.document);
        pending.current = null;
        try {
          sessionStorage.removeItem(slot);
        } catch {
          /* Optional tab storage. */
        }
      } catch (cause) {
        status(errorMessage(cause));
        return;
      } finally {
        busy.current = false;
        setSending(false);
      }
    } else if (!local(checked.values)) {
      status(t('表格内容超过保存范围。'));
      return;
    }
    setAnswers({});
    status(t('记录已写入工作表。'));
  }
  return (
    <div className="sheet-entry">
      <div className="sheet-fields">
        {fields.map((q) => {
          const label = q.label || headers[q.column]!,
            value = answers[q.column] ?? '';
          if (q.type === 'multiple')
            return (
              <fieldset className="form-options" key={q.column}>
                <legend>
                  {label}
                  {q.required && ' *'}
                </legend>
                {q.options?.map((option) => (
                  <label key={option} className="form-check">
                    <input
                      type="checkbox"
                      disabled={!canSubmit || sending}
                      checked={value.split('\n').includes(option)}
                      onChange={(e) => {
                        const selected = new Set(value ? value.split('\n') : []);
                        if (e.target.checked) selected.add(option);
                        else selected.delete(option);
                        answer(q.column, q.options!.filter((o) => selected.has(o)).join('\n'));
                      }}
                    />
                    {option}
                  </label>
                ))}
              </fieldset>
            );
          return (
            <label className="field" key={q.column}>
              {label}
              {q.required && ' *'}
              {q.type === 'single' ? (
                <select
                  value={value}
                  aria-label={label}
                  aria-required={q.required}
                  disabled={!canSubmit || sending}
                  onChange={(e) => answer(q.column, e.target.value)}
                >
                  <option value="">{t('请选择')}</option>
                  {q.options?.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={label}
                  aria-required={q.required}
                  type={q.type}
                  value={value}
                  disabled={!canSubmit || sending}
                  maxLength={q.type === 'text' ? (q.max ?? 32767) : undefined}
                  min={q.type === 'number' ? q.min : undefined}
                  max={q.type === 'number' ? q.max : undefined}
                  onChange={(e) => answer(q.column, e.target.value)}
                />
              )}
            </label>
          );
        })}
      </div>
      <button
        type="button"
        className="button button-secondary"
        disabled={!canSubmit || sending}
        onClick={() => void send()}
      >
        {t(form.collecting ? '提交回答' : '添加记录')}
      </button>
      {form.collecting && !destination && <small>{t(editable ? '保存工作表后即可提交。' : '空间成员可在项目中填写。')}</small>}
      {message && <output aria-live="polite">{message}</output>}
    </div>
  );
}
