import { useState } from 'react';
import { t } from '../i18n';
import { send, useRemote, type Action, type Crew, type Post, type Source } from './model';
const labels: Record<string, string> = {
  open: '招募中',
  closed: '招募已关闭',
  completed: '已交付',
  withdrawn: '已撤回',
  applied: '已报名',
  offered: '待确认入队',
  accepted: '已入队',
  declined: '已拒绝',
  expired: '条件已失效',
  left: '已退队',
  edit: '可编辑',
  read: '可阅读',
  comment: '可评论',
};
export function Crews({
  actor,
  tick,
  run,
  sources,
  onRoom,
  onPost,
  onProfile,
  onReport,
}: {
  actor: string;
  tick: number;
  run: Action;
  sources: Source[];
  onRoom: (id: string) => void;
  onPost: (id: string) => void;
  onProfile: (id: string) => void;
  onReport: (kind: string, id: string) => void;
}) {
  const [id, setId] = useState(''),
    [q, setQ] = useState(''),
    [mine, setMine] = useState(false),
    [create, setCreate] = useState(false),
    [job, setJob] = useState(''),
    [file, setFile] = useState(''),
    [config, setConfig] = useState(false);
  const list = useRemote<{ items: Crew[] }>(
    '/social/crews?' + new URLSearchParams({ q, mine: mine ? 'yes' : 'no' }),
    tick,
  );
  const detail = useRemote<Crew>(id ? '/social/crews/' + id : null, tick, 6000),
    c = detail?.value;
  const own = useRemote<{ items: Post[] }>('/social/posts?feed=mine', tick),
    works = own?.value?.items.filter((w) => w.kind === 'work' && w.state === 'published') ?? [];
  const path = '/crews/' + id,
    owner = c?.owner === actor;
  const files = useRemote<{
    items: { document_id: string; user_id: string; title: string; permission: string }[];
  }>(c?.joined ? '/social' + path + '/files' : null, tick);
  const doc = useRemote<{
    document: { id: string; title: string; body: string; version: number };
    permission: string;
    comments: { id: string; display_name: string; body: string }[];
  }>(file && c?.joined ? '/social' + path + '/files/' + file : null, tick);
  const select = (k: string) => {
    setId(k);
    setCreate(false);
    setFile('');
    setJob('');
    setConfig(false);
  };
  const manage = (body: unknown) =>
    run(async () => {
      await send('PUT', path + '/manage', body);
    });
  return (
    <section className="community-columns">
      <div className="community-side">
        <div className="community-line">
          <select
            aria-label={t('项目范围')}
            value={mine ? 'mine' : 'all'}
            onChange={(e) => setMine(e.target.value === 'mine')}
          >
            <option value="all">{t('发现项目')}</option>
            <option value="mine">{t('我参与的项目')}</option>
          </select>
          <button
            className="button button-primary"
            onClick={() => {
              setCreate(true);
              setId('');
            }}
          >
            {t('发布项目')}
          </button>
        </div>
        <input
          type="search"
          aria-label={t('搜索项目或岗位')}
          placeholder={t('搜索项目或岗位')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {list?.value?.items.map((p) => (
          <button
            className={'community-item ' + (id === p.id ? 'selected' : '')}
            key={p.id}
            onClick={() => select(p.id)}
          >
            <strong>{p.title}</strong>
            <small>
              {t(labels[p.state] ?? p.state)}
              {p.skills.length ? ' · ' + p.skills.join(' / ') : ''}
            </small>
          </button>
        ))}
        {list?.error && <p role="alert">{list.error}</p>}
        {list?.value && !list.value.items.length && (
          <p className="community-empty">{t('暂无项目')}</p>
        )}
      </div>
      <div className="community-main">
        {create ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              void run(async () => {
                const p = await send<{ id: string }>('POST', '/crews', {
                  title: d.get('title'),
                  summary: d.get('summary'),
                  skills: String(d.get('skills'))
                    .split(/[，,]/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                  location: d.get('location'),
                  deadline: d.get('deadline')
                    ? new Date(String(d.get('deadline'))).toISOString()
                    : null,
                  roles: [
                    { title: d.get('role'), terms: d.get('terms'), seats: Number(d.get('seats')) },
                  ],
                });
                select(p.id);
              });
            }}
          >
            <h3>{t('发布创作项目')}</h3>
            {(
              [
                ['title', '项目名称', true],
                ['summary', '项目说明', true],
                ['skills', '技能标签', false],
                ['location', '协作地点', false],
                ['role', '招募岗位', true],
                ['terms', '岗位条件', true],
              ] as const
            ).map(([n, label, required]) => (
              <label key={n}>
                {t(label)}
                <input name={n} required={required} />
              </label>
            ))}
            <label>
              {t('招募名额')}
              <input type="number" name="seats" min={1} max={100} defaultValue={1} required />
            </label>
            <label>
              {t('报名截止')}
              <input name="deadline" type="datetime-local" />
            </label>
            <button className="button button-primary">{t('发布招募')}</button>
          </form>
        ) : !c ? (
          <p className="community-empty">{detail?.error ?? t('选择项目查看招募详情')}</p>
        ) : (
          <article className="community-detail">
            <header>
              <small>{t(labels[c.state] ?? c.state)}</small>
              <h3>{c.title}</h3>
              <p>{c.summary}</p>
              {!owner && (
                <button className="text-button" onClick={() => onReport('crew', c.id)}>
                  {t('举报')}
                </button>
              )}
            </header>
            {c.deadline && (
              <small>
                {t('报名截止')} · {new Date(c.deadline).toLocaleString()}
              </small>
            )}
            {c.joined && (
              <div className="community-line">
                <button
                  onClick={() =>
                    void run(async () => {
                      const r = await send<{ id: string }>('PUT', path + '/manage', {
                        action: 'room',
                      });
                      onRoom(r.id);
                    })
                  }
                >
                  {t('进入项目群')}
                </button>
                {owner ? (
                  <button onClick={() => setConfig(!config)}>{t('管理招募')}</button>
                ) : (
                  <button
                    className="text-button"
                    onClick={() => {
                      if (confirm(t('确认退出项目团队？'))) void manage({ action: 'leave' });
                    }}
                  >
                    {t('退出团队')}
                  </button>
                )}
              </div>
            )}
            {config && owner && (
              <div className="community-card">
                <div className="community-line">
                  {(c.state === 'open' ? ['closed', 'completed'] : ['open']).map((state) => (
                    <button
                      key={state}
                      onClick={() =>
                        void manage({ action: 'status', state, expectedVersion: c.version })
                      }
                    >
                      {t(
                        state === 'open'
                          ? '重新开放招募'
                          : state === 'closed'
                            ? '关闭招募'
                            : '标记已交付',
                      )}
                    </button>
                  ))}
                </div>
                <form
                  key={c.version}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const d = new FormData(e.currentTarget);
                    void manage({
                      action: 'role',
                      title: d.get('title'),
                      terms: d.get('terms'),
                      seats: Number(d.get('seats')),
                      closed: false,
                      expectedVersion: c.version,
                    });
                  }}
                >
                  <input
                    aria-label={t('新增岗位名称')}
                    name="title"
                    required
                    placeholder={t('新增岗位名称')}
                  />
                  <input
                    aria-label={t('岗位条件')}
                    name="terms"
                    required
                    placeholder={t('岗位条件')}
                  />
                  <input
                    aria-label={t('招募名额')}
                    type="number"
                    name="seats"
                    min={1}
                    max={100}
                    defaultValue={1}
                  />
                  <button>{t('添加岗位')}</button>
                </form>
              </div>
            )}
            {c.roles.map((r) => (
              <section className="community-card" key={r.id}>
                <div className="community-line">
                  <strong>{r.title}</strong>
                  <small>
                    {r.filled}/{r.seats}
                  </small>
                </div>
                <p>{r.terms}</p>
                {config && owner && (
                  <form
                    key={r.version}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      void manage({
                        action: 'role',
                        role: r.id,
                        title: r.title,
                        terms: d.get('terms'),
                        seats: Number(d.get('seats')),
                        closed: d.has('closed'),
                        expectedVersion: r.version,
                      });
                    }}
                  >
                    <input name="terms" aria-label={t('岗位条件')} defaultValue={r.terms} />
                    <input
                      name="seats"
                      aria-label={t('招募名额')}
                      type="number"
                      min={Math.max(1, r.filled)}
                      max={100}
                      defaultValue={r.seats}
                    />
                    <label className="community-check">
                      <input name="closed" type="checkbox" defaultChecked={r.closed} />
                      {t('关闭岗位')}
                    </label>
                    <button>{t('变更招募条件')}</button>
                  </form>
                )}
                {!c.joined && c.state === 'open' && !r.closed && r.filled < r.seats && (
                  <button onClick={() => setJob(r.id)}>{t('报名此岗位')}</button>
                )}
                {job === r.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      void run(async () => {
                        await send('POST', path + '/applications', {
                          role: r.id,
                          expectedVersion: r.version,
                          statement: d.get('statement'),
                          work: d.get('work') || undefined,
                        });
                        setJob('');
                      });
                    }}
                  >
                    <label>
                      {t('报名说明')}
                      <textarea
                        name="statement"
                        defaultValue={
                          c.applications.find(
                            (a) => a.role_id === r.id && a.actor === actor && a.state === 'applied',
                          )?.statement
                        }
                        required
                      />
                    </label>
                    <select name="work" aria-label={t('附代表作品')}>
                      <option value="">{t('附代表作品')}</option>
                      {works.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.title}
                        </option>
                      ))}
                    </select>
                    <button>{t('提交报名')}</button>
                  </form>
                )}
              </section>
            ))}
            {c.applications.map((a) => (
              <div className="community-card" key={a.id}>
                <b>
                  {a.display_name} · {t(labels[a.state] ?? a.state)}
                </b>
                <p>{a.statement}</p>
                {a.work_id && <button onClick={() => onPost(a.work_id!)}>{t('查看代表作')}</button>}
                <div className="community-line">
                  {(a.state === 'applied'
                    ? owner
                      ? ['offer', 'decline']
                      : ['withdraw']
                    : a.state === 'offered'
                      ? owner
                        ? ['decline']
                        : ['accept', 'decline']
                      : []
                  ).map((action) => (
                    <button
                      key={action}
                      onClick={() =>
                        void run(async () => {
                          await send('POST', path + '/applications/' + a.id, { action });
                        })
                      }
                    >
                      {t(
                        (
                          {
                            offer: '发出入队邀请',
                            accept: '确认入队',
                            decline: '拒绝',
                            withdraw: '撤回报名',
                          } as Record<string, string>
                        )[action]!,
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {c.members.map((m) => (
              <div className="community-line" key={m.user_id}>
                <button className="text-button" onClick={() => onProfile(m.user_id)}>
                  {m.display_name}
                </button>
                {m.credit_approved && <small>{m.credit}</small>}
                {owner && config && m.user_id !== actor && (
                  <>
                    <button onClick={() => void manage({ action: 'transfer', target: m.user_id })}>
                      {t('移交队长')}
                    </button>
                    <button
                      onClick={() => {
                        if (confirm(t('确认移除队员？')))
                          void manage({ action: 'remove', target: m.user_id });
                      }}
                    >
                      {t('移除队员')}
                    </button>
                  </>
                )}
              </div>
            ))}
            {c.pendingOwner === actor && (
              <button onClick={() => void manage({ action: 'accept-owner' })}>
                {t('接受队长身份')}
              </button>
            )}
            {owner && config && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  void run(async () => {
                    await send('PUT', path + '/grants', {
                      target: d.get('target'),
                      document: d.get('document'),
                      permission: d.get('permission'),
                    });
                  });
                }}
              >
                <h4>{t('文件授权')}</h4>
                <select name="target" aria-label={t('选择队员')}>
                  {c.members
                    .filter((m) => m.user_id !== actor)
                    .map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name}
                      </option>
                    ))}
                </select>
                <select name="document" aria-label={t('选择文档')}>
                  {sources
                    .filter((s) => s.kind === 'document')
                    .map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.title}
                      </option>
                    ))}
                </select>
                <select name="permission" aria-label={t('文件权限')}>
                  {['read', 'comment', 'edit', 'revoke'].map((x) => (
                    <option key={x} value={x}>
                      {t(labels[x] ?? '撤销授权')}
                    </option>
                  ))}
                </select>
                <button
                  disabled={c.members.length < 2 || !sources.some((s) => s.kind === 'document')}
                >
                  {t('保存授权')}
                </button>
              </form>
            )}
            {files?.value?.items.map((f) => (
              <div className="community-line" key={f.user_id + f.document_id}>
                {f.user_id === actor ? (
                  <button onClick={() => setFile(f.document_id)}>{f.title}</button>
                ) : (
                  <span>{f.title}</span>
                )}
                <small>{t(labels[f.permission]!)}</small>
              </div>
            ))}
            {doc?.value && (
              <div className="community-card">
                <form
                  key={doc.value.document.version}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const d = new FormData(e.currentTarget);
                    void run(async () => {
                      await send('PATCH', path + '/files/' + file, {
                        title: d.get('title'),
                        body: d.get('body'),
                        expectedVersion: doc.value!.document.version,
                      });
                    });
                  }}
                >
                  <input
                    name="title"
                    aria-label={t('文件标题')}
                    defaultValue={doc.value.document.title}
                    readOnly={doc.value.permission !== 'edit'}
                  />
                  <textarea
                    name="body"
                    aria-label={t('正文')}
                    defaultValue={doc.value.document.body}
                    readOnly={doc.value.permission !== 'edit'}
                  />
                  {doc.value.permission === 'edit' && <button>{t('保存文件')}</button>}
                </form>
                {doc.value.comments.map((m) => (
                  <p key={m.id}>
                    {m.display_name} · {m.body}
                  </p>
                ))}
                {doc.value.permission !== 'read' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      void run(async () => {
                        await send('POST', path + '/files/' + file + '/comments', {
                          body: d.get('body'),
                        });
                      });
                    }}
                  >
                    <input name="body" aria-label={t('文件评论')} required />
                    <button>{t('发表评论')}</button>
                  </form>
                )}
              </div>
            )}
            {c.joined && (
              <details>
                <summary>{t('成果与署名')}</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const d = new FormData(e.currentTarget);
                    void manage({
                      action: 'credit',
                      name: d.get('credit'),
                      approved: d.has('approved'),
                    });
                  }}
                >
                  <label>
                    {t('我的署名')}
                    <input
                      name="credit"
                      defaultValue={c.members.find((m) => m.user_id === actor)?.credit}
                    />
                  </label>
                  <label className="community-check">
                    <input
                      type="checkbox"
                      name="approved"
                      defaultChecked={c.members.find((m) => m.user_id === actor)?.credit_approved}
                    />
                    {t('同意公开署名')}
                  </label>
                  <button>{t('保存署名')}</button>
                </form>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const d = new FormData(e.currentTarget);
                    void manage({ action: 'outcome', post: d.get('post') });
                  }}
                >
                  <select name="post" aria-label={t('选择已发布作品')}>
                    {works.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.title}
                      </option>
                    ))}
                  </select>
                  <button disabled={!works.length}>{t('提交团队成果')}</button>
                </form>
              </details>
            )}
            {c.outcomes.map((w) => (
              <div className="community-line" key={w.id}>
                <button onClick={() => onPost(w.id)}>{w.title}</button>
                {owner && (
                  <button
                    onClick={() =>
                      void manage({ action: 'approve-outcome', post: w.id, approved: !w.approved })
                    }
                  >
                    {t(w.approved ? '撤回展示' : '确认展示')}
                  </button>
                )}
              </div>
            ))}
          </article>
        )}
      </div>
    </section>
  );
}
