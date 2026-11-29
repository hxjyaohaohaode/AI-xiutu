import { useEffect, useState } from 'react';
import { Portfolio } from './Portfolio';
import { CaseReview } from './CaseReview';
import QRCode from 'qrcode-generator';
import { t } from '../i18n';
import {
  send,
  upload,
  useRemote,
  type Action,
  type ContactBook,
  type Member,
  type Profile,
} from './model';
import type { Space } from '../lib/types';

export function CardCode({ code }: { code: string }) {
  const qr = QRCode(0, 'M');
  qr.addData('creator:' + code);
  qr.make();
  return (
    <a download="creator-card.gif" href={qr.createDataURL(6, 16)}>
      <img className="community-qr" alt={t('个人名片码')} src={qr.createDataURL(5, 16)} />
    </a>
  );
}
async function scan(file: File) {
  if (file.size > 12 * 1024 * 1024) throw Error(t('图片过大'));
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height)),
      c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bitmap.width * ratio));
    c.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = c.getContext('2d');
    if (!ctx) throw Error(t('无法读取图片'));
    ctx.drawImage(bitmap, 0, 0, c.width, c.height);
    const { default: jsQR } = await import('jsqr');
    const j = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    const m = /^creator:([a-f0-9]{16})$/.exec(j?.data ?? '');
    if (!m) throw Error(t('未识别到个人名片码'));
    return m[1]!;
  } finally {
    bitmap.close();
  }
}
type Card = Member & {
  code: string | null;
  bio?: string;
  skills?: string;
  cooperation?: string;
  has_avatar: boolean;
  can_message: boolean;
  following: boolean;
  requests_open: boolean;
  works: { id: string; title: string }[];
  circles: { id: string; name: string }[];
};
export function People({
  actor,
  tick,
  run,
  book,
  spaces,
  target,
  onTarget,
  onRoom,
  onPost,
  onReport,
  onCircle,
}: {
  actor: string;
  tick: number;
  run: Action;
  book?: ContactBook;
  spaces: Space[];
  target: string;
  onTarget: (id: string) => void;
  onRoom: (id: string) => void;
  onPost: (id: string) => void;
  onReport: (kind: string, id: string) => void;
  onCircle: (id: string) => void;
}) {
  const [q, setQ] = useState(''),
    [team, setTeam] = useState(''),
    [tag, setTag] = useState(''),
    [note, setNote] = useState('');
  const people = useRemote<{ items: Member[] }>(
    q.trim() ? '/social/people?q=' + encodeURIComponent(q.trim()) : null,
    tick,
  );
  const roster = useRemote<{ members: { userId: string; displayName: string }[] }>(
    team ? '/spaces/' + team + '/members' : null,
    tick,
  );
  const card = useRemote<Card>(target ? '/social/people/' + target : null, tick),
    p = card?.value,
    contact = book?.items.find((x) => x.id === target);
  const msg = (id: string) =>
    run(async () => {
      const room = await send<{ id: string }>('POST', '/rooms', { kind: 'dm', target: id });
      onRoom(room.id);
    });
  const relation = (id: string, action: string) =>
    run(async () => {
      await send('PUT', '/people/' + id + '/relation', { action });
      if (action === 'block') onTarget('');
    });
  const shortlist = (people?.value?.items ?? []).map((m) => (
    <button key={m.id} className="community-item" onClick={() => onTarget(m.id)}>
      {m.display_name}
    </button>
  ));
  return (
    <section className="community-columns">
      <div className="community-side">
        <div className="community-line">
          <input
            type="search"
            aria-label={t('搜索好友或名片号')}
            placeholder={t('搜索好友或名片号')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <label className="community-upload">
            {t('识别名片码')}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void run(async () => setQ(await scan(f)));
              }}
            />
          </label>
        </div>
        {q && (
          <div className="community-list">
            {people?.error && <p role="alert">{people.error}</p>}
            {shortlist}
            {people?.value && !shortlist.length && <small>{t('未找到匹配成员')}</small>}
          </div>
        )}
        <select aria-label={t('团队通讯录')} value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">{t('团队通讯录')}</option>
          {spaces
            .filter((s) => s.kind === 'team')
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
        {roster?.value?.members
          .filter((m) => m.userId !== actor)
          .map((m) => (
            <div className="community-line" key={m.userId}>
              <button className="text-button" onClick={() => onTarget(m.userId)}>
                {m.displayName}
              </button>
              <button className="text-button" onClick={() => void msg(m.userId)}>
                {t('私聊')}
              </button>
            </div>
          ))}
        <h3>{t('好友')}</h3>
        <select aria-label={t('好友标签')} value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">{t('全部好友')}</option>
          {[...new Set(book?.items.flatMap((m) => m.tags ?? []))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        {book?.items
          .filter((m) => !tag || m.tags?.includes(tag))
          .map((m) => (
            <button className="community-item" key={m.id} onClick={() => onTarget(m.id)}>
              {m.starred ? '★ ' : ''}
              {m.nickname || m.display_name}
            </button>
          ))}
        <h3>{t('好友申请')}</h3>
        {book?.requests.slice(0, 24).map((r) => (
          <div className="community-card" key={r.id}>
            <strong>{r.display_name}</strong>
            <small>
              {t(r.kind === 'friend' ? '好友申请' : '私信请求')} ·{' '}
              {t(
                (
                  {
                    accepted: '已接受',
                    declined: '已谢绝',
                    pending: '等待回应',
                    withdrawn: '已撤回',
                    expired: '已失效',
                  } as Record<string, string>
                )[r.state] ?? r.state,
              )}
            </small>
            <p>{r.note}</p>
            {r.state === 'pending' && (
              <div className="community-line">
                {(r.outgoing ? ['withdraw'] : ['accept', 'decline']).map((a) => (
                  <button
                    key={a}
                    onClick={() =>
                      void run(async () => {
                        await send('POST', '/requests/' + r.id, { action: a });
                      })
                    }
                  >
                    {t(a === 'accept' ? '接受' : a === 'decline' ? '拒绝' : '撤回')}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {book?.blocks.map((m) => (
          <div className="community-line" key={m.id}>
            {m.display_name}
            <button onClick={() => void relation(m.id, 'unblock')}>{t('解除拉黑')}</button>
          </div>
        ))}
      </div>
      <div className="community-main">
        {card?.error && <p role="alert">{card.error}</p>}
        {!target && <p className="community-empty">{t('选择成员查看主页')}</p>}
        {p && (
          <>
            <div className="community-line">
              {p.has_avatar && (
                <img
                  className="community-avatar"
                  src={'/v1/social/people/' + p.id + '/avatar'}
                  alt=""
                />
              )}
              <h3>{p.display_name}</h3>
            </div>
            <p>{p.bio}</p>
            {p.skills && <p>{p.skills}</p>}
            {p.cooperation && <p>{p.cooperation}</p>}
            {p.code && (
              <details>
                <summary>{t('个人名片码')}</summary>
                <CardCode code={p.code} />
                <small>{p.code}</small>
              </details>
            )}
            {target !== actor && (
              <>
                <div className="community-line">
                  <button
                    onClick={() => void relation(target, p.following ? 'unfollow' : 'follow')}
                  >
                    {t(p.following ? '取消关注' : '关注')}
                  </button>
                  {p.can_message && (
                    <button className="button button-primary" onClick={() => void msg(target)}>
                      {t('私聊')}
                    </button>
                  )}
                  {!p.friends && (
                    <>
                      <input
                        value={note}
                        maxLength={200}
                        aria-label={t('申请留言')}
                        placeholder={t('申请留言')}
                        onChange={(e) => setNote(e.target.value)}
                      />
                      <button
                        onClick={() =>
                          void run(async () => {
                            await send('POST', '/requests', {
                              target,
                              kind: 'friend',
                              note,
                              origin: 'card',
                            });
                          })
                        }
                      >
                        {t('添加好友')}
                      </button>
                      {p.requests_open && (
                        <button
                          onClick={() =>
                            void run(async () => {
                              await send('POST', '/requests', {
                                target,
                                kind: 'message',
                                note,
                                origin: 'card',
                              });
                            })
                          }
                        >
                          {t('申请私信')}
                        </button>
                      )}
                    </>
                  )}
                  <button className="text-button" onClick={() => onReport('profile', target)}>
                    {t('举报')}
                  </button>
                  <button
                    className="text-button"
                    onClick={() => {
                      if (confirm(t('确认拉黑此成员？'))) void relation(target, 'block');
                    }}
                  >
                    {t('拉黑')}
                  </button>
                </div>
                {contact && (
                  <form
                    key={target + ':' + JSON.stringify(contact)}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      void run(async () => {
                        await send('PUT', '/contacts/' + target, {
                          nickname: d.get('nickname'),
                          tags: String(d.get('tags') ?? '')
                            .split(/[，,]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                          starred: d.has('starred'),
                          chatOnly: d.has('chatOnly'),
                          hideMine: d.has('hideMine'),
                          hideTheirs: d.has('hideTheirs'),
                        });
                      });
                    }}
                  >
                    <label>
                      {t('好友备注')}
                      <input name="nickname" defaultValue={contact.nickname} />
                    </label>
                    <label>
                      {t('好友标签')}
                      <input name="tags" defaultValue={contact.tags?.join('，')} />
                    </label>
                    {(
                      [
                        ['starred', '星标好友', contact.starred],
                        ['chatOnly', '仅聊天', contact.chat_only],
                        ['hideMine', '不让对方看我的动态', contact.hide_mine],
                        ['hideTheirs', '不看对方的动态', contact.hide_theirs],
                      ] as const
                    ).map(([key, label, v]) => (
                      <label className="community-check" key={key}>
                        <input name={key} type="checkbox" defaultChecked={v} />
                        {t(label)}
                      </label>
                    ))}
                    <div className="community-line">
                      <button>{t('保存')}</button>
                      <button
                        type="button"
                        onClick={() => {
                          if (confirm(t('确认删除好友？'))) void relation(target, 'unfriend');
                        }}
                      >
                        {t('删除好友')}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
            {p.works.map((w) => (
              <button key={w.id} className="community-item" onClick={() => onPost(w.id)}>
                {w.title}
              </button>
            ))}
            {p.circles.map((c) => (
              <button key={c.id} className="text-button" onClick={() => onCircle(c.id)}>
                {c.name}
              </button>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
export function ProfileEditor({
  tick,
  run,
  operator,
}: {
  tick: number;
  run: Action;
  operator: boolean;
}) {
  const profile = useRemote<Profile>('/social/me', tick),
    p = profile?.value;
  const receipts = useRemote<{
    items: {
      id: string;
      kind: string;
      state: string;
      mine: boolean;
      review_reason: string;
      review_result: string;
    }[];
  }>('/social/reports', tick);
  const [file, setFile] = useState<File>(),
    [size, setSize] = useState(1),
    [x, setX] = useState(0),
    [y, setY] = useState(0),
    [preview, setPreview] = useState('');
  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!p) return <p>{profile?.error ?? t('正在加载…')}</p>;
  return (
    <section className="community-columns">
      <div className="community-side">
        <CardCode code={p.code} />
        <small>{p.code}</small>
        {(preview || p.avatar_id) && (
          <img
            className="community-avatar-preview"
            alt={t('头像预览')}
            src={preview || '/v1/social/people/' + p.user_id + '/avatar'}
          />
        )}
        <label className="community-upload">
          {t('选择头像')}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        </label>
        {file && (
          <>
            {(
              [
                [t('裁剪比例'), size, setSize, 0.1],
                [t('水平起点'), x, setX, 0],
                [t('垂直起点'), y, setY, 0],
              ] as const
            ).map(([s, v, fn, min]) => (
              <label key={s}>
                {s}
                <input
                  type="range"
                  min={min}
                  max={1}
                  step=".01"
                  value={v}
                  onChange={(e) => fn(Number(e.target.value))}
                />
              </label>
            ))}
            <button
              onClick={() =>
                void run(async () => {
                  const image = await upload(file);
                  await send('PUT', '/me/avatar', {
                    image,
                    expectedVersion: p.version,
                    crop: { left: x, top: y, size },
                  });
                  setFile(undefined);
                })
              }
            >
              {t('应用头像')}
            </button>
          </>
        )}
        {p.avatar_id && (
          <button
            onClick={() =>
              void run(async () => {
                await send('PUT', '/me/avatar', { image: null, expectedVersion: p.version });
              })
            }
          >
            {t('移除头像')}
          </button>
        )}
      </div>
      <div className="community-main">
        <form
          key={p.version}
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            void run(async () => {
              await send('PUT', '/me', {
                expectedVersion: p.version,
                bio: d.get('bio'),
                skills: d.get('skills'),
                cooperation: d.get('cooperation'),
                discoverable: d.has('discoverable'),
                requestsOpen: d.has('requestsOpen'),
                teamDirect: d.has('teamDirect'),
                bioScope: d.get('bioScope'),
                workScope: d.get('workScope'),
                circlesScope: d.get('circlesScope'),
                momentDays: Number(d.get('days')),
              });
            });
          }}
        >
          {(
            [
              ['bio', '个人简介', p.bio],
              ['skills', '创作技能', p.skills],
              ['cooperation', '合作意向', p.cooperation],
            ] as const
          ).map(([n, label, v]) => (
            <label key={n}>
              {t(label)}
              <input name={n} defaultValue={v} />
            </label>
          ))}
          {(
            [
              ['bioScope', '简介可见范围', p.bio_scope],
              ['workScope', '主页作品可见范围', p.work_scope],
              ['circlesScope', '加入的社群可见范围', p.circles_scope],
            ] as const
          ).map(([n, label, v]) => (
            <label key={n}>
              {t(label)}
              <select name={n} defaultValue={v}>
                <option value="public">{t('公开')}</option>
                <option value="friends">{t('好友')}</option>
                <option value="self">{t('仅自己')}</option>
              </select>
            </label>
          ))}
          <label>
            {t('朋友圈历史可见范围')}
            <select name="days" defaultValue={p.moment_days}>
              <option value="0">{t('全部')}</option>
              <option value="3">{t('最近三天')}</option>
              <option value="180">{t('最近半年')}</option>
            </select>
          </label>
          <label className="community-check">
            <input type="checkbox" name="discoverable" defaultChecked={p.discoverable} />
            {t('允许搜索我的名片')}
          </label>
          <label className="community-check">
            <input type="checkbox" name="requestsOpen" defaultChecked={p.requests_open} />
            {t('接收陌生人私信请求')}
          </label>
          <label className="community-check">
            <input type="checkbox" name="teamDirect" defaultChecked={p.team_direct} />
            {t('与同样开启此项的团队成员直接私聊')}
          </label>
          <button className="button button-primary">{t('保存主页')}</button>
        </form>
        <Portfolio tick={tick} run={run} version={p.version} />
        {operator && <CaseReview tick={tick} run={run} />}
        {receipts?.value?.items.map((r) => (
          <section className="community-card" key={r.id}>
            <b>
              {t('举报回执')} · {r.id.slice(0, 8)}
            </b>
            <small>
              {t(
                (
                  {
                    open: '等待审核',
                    upheld: '已处置',
                    dismissed: '未采纳',
                    appealed: '复核中',
                    reversed: '已更正',
                    confirmed: '维持原决定',
                  } as Record<string, string>
                )[r.state] ?? r.state,
              )}
            </small>
            <p>{r.review_result || r.review_reason}</p>
            {((r.mine && r.state === 'dismissed') || (!r.mine && r.state === 'upheld')) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const reason = new FormData(e.currentTarget).get('reason');
                  void run(async () => {
                    await send('POST', '/reports/' + r.id + '/appeal', { reason });
                  });
                }}
              >
                <input name="reason" aria-label={t('申诉理由')} required minLength={2} />
                <button>{t('提交申诉')}</button>
              </form>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}
