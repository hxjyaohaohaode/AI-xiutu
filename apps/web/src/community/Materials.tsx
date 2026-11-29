import { useState } from 'react';
import { t } from '../i18n';
import type { Project } from '../lib/types';
import { send, useRemote, type Action, type Source } from './model';
type Transfer = {
  id: string;
  creator: string;
  kind: string;
  title: string;
  excerpts: { name: string; text: string }[];
  recipient_names: { id: string; display_name: string }[];
  consented: boolean | null;
  ready: boolean;
};
type Preview = {
  signature: string;
  projectTitle: string;
  recipients: { id: string; display_name: string }[];
  messages: { id: string; name: string; text: string }[];
};
export function Materials({
  room,
  actor,
  selected,
  tick,
  run,
  onDone,
  onOpen,
  active,
}: {
  room: string;
  actor: string;
  selected: string[];
  tick: number;
  run: Action;
  onDone: () => void;
  onOpen: (s: Source) => void;
  active: boolean;
}) {
  const pending = useRemote<{ items: Transfer[] }>(
    '/social/rooms/' + room + '/transfers',
    tick,
    5000,
  );
  const projects = useRemote<{ projects: Project[] }>(active ? '/projects' : null, tick),
    [project, setProject] = useState(''),
    [kind, setKind] = useState('note'),
    [title, setTitle] = useState(''),
    [preview, setPreview] = useState<{ intent: string; data: Preview }>();
  const body = { messages: selected, project, kind, title },
    intent = JSON.stringify(body),
    current = preview?.intent === intent ? preview.data : null;
  const action = (k: string) =>
    t(k === 'note' ? '项目笔记' : k === 'task' ? '项目任务' : '供 AI 使用的文档');
  return (
    <>
      {active && (
        <form
          className="community-card"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              if (!current) {
                const data = await send<Preview>('POST', '/rooms/' + room + '/transfers', body);
                setPreview({ intent, data });
              } else {
                await send('POST', '/rooms/' + room + '/transfers', {
                  ...body,
                  signature: current.signature,
                });
                setPreview(undefined);
                onDone();
              }
            });
          }}
        >
          <label>
            {t('目标项目')}
            <select value={project} onChange={(e) => setProject(e.target.value)} required>
              <option value="">{t('选择项目')}</option>
              {projects?.value?.projects
                .filter((p) => ['editor', 'admin', 'owner'].includes(p.role))
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
          </label>
          <select value={kind} aria-label={t('转存形式')} onChange={(e) => setKind(e.target.value)}>
            {['note', 'task', 'assistant'].map((k) => (
              <option key={k} value={k}>
                {action(k)}
              </option>
            ))}
          </select>
          <label>
            {t('标题')}
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={120}
            />
          </label>
          {current && (
            <>
              <p>
                {current.projectTitle} · {t('当前接收成员')} ·{' '}
                {current.recipients.map((x) => x.display_name).join('、')}
              </p>
              {current.messages.map((m) => (
                <blockquote key={m.id}>
                  {m.name} · {m.text}
                </blockquote>
              ))}
              <small>
                {t('确认后生成独立副本，目标项目的后续授权会影响可见范围。')}
                {kind === 'assistant' && t('准备文档免费，调用 AI 时另行确认模型和预算。')}
              </small>
            </>
          )}
          <button disabled={!selected.length || !project || !title.trim()}>
            {t(current ? '确认内容与接收范围' : '预览转存')} · {selected.length}
          </button>
        </form>
      )}
      {pending?.value?.items.map((v) => (
        <details key={v.id} className="community-card">
          <summary>
            {action(v.kind)} · {v.title} · {t(v.ready ? '已获授权' : '等待授权')}
          </summary>
          <p>
            {t('当前接收成员')} · {v.recipient_names.map((x) => x.display_name).join('、')}
          </p>
          {v.excerpts.map((m, i) => (
            <blockquote key={i}>
              {m.name} · {m.text}
            </blockquote>
          ))}
          <div className="community-line">
            {v.consented === false && (
              <button
                onClick={() =>
                  void run(async () => {
                    await send('POST', '/rooms/' + room + '/transfers/' + v.id, {
                      action: 'approve',
                    });
                  })
                }
              >
                {t('同意所选内容转存')}
              </button>
            )}
            <button
              onClick={() =>
                void run(async () => {
                  await send('POST', '/rooms/' + room + '/transfers/' + v.id, {
                    action: 'decline',
                  });
                })
              }
            >
              {t('撤销转存申请')}
            </button>
            {v.creator === actor && v.ready && (
              <button
                onClick={() =>
                  void run(async () => {
                    const r = await send<{ id: string; projectId: string; kind: string }>(
                      'POST',
                      '/rooms/' + room + '/transfers/' + v.id,
                      { action: 'commit' },
                    );
                    if (r.kind !== 'task')
                      onOpen({
                        kind: 'document',
                        id: r.id,
                        projectId: r.projectId,
                        version: 1,
                        title: v.title,
                      });
                  })
                }
              >
                {t('生成到项目')}
              </button>
            )}
          </div>
        </details>
      ))}
    </>
  );
}
