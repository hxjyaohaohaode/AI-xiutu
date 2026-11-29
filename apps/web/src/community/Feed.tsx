import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { t } from '../i18n';
import { secureUuid } from '../lib/uuid';
import {
  send,
  upload,
  useRemote,
  type Action,
  type Circle,
  type ContactBook,
  type Post,
  type Source,
} from './model';
const feedLabels = [
  ['latest', '最新作品'],
  ['following', '关注'],
  ['moments', '朋友圈'],
  ['saved', '我的收藏'],
  ['subscribed', '订阅'],
  ['mine', '我的发布'],
  ['circle', '社群'],
] as const;
export function Feed({
  initialSource,
  actor,
  tick,
  run,
  book,
  sources,
  postId,
  setPost,
  circleId,
  setCircle,
  onProfile,
  onReport,
  onSource,
}: {
  initialSource?: Source;
  actor: string;
  tick: number;
  run: Action;
  book?: ContactBook;
  sources: Source[];
  postId: string;
  setPost: (s: string) => void;
  circleId: string;
  setCircle: (s: string) => void;
  onProfile: (s: string) => void;
  onReport: (kind: string, id: string, context?: string) => void;
  onSource: (source: Source) => void;
}) {
  const [feed, setFeed] = useState<string>(circleId ? 'circle' : 'latest'),
    [q, setQ] = useState(''),
    [compose, setCompose] = useState(!!initialSource),
    [edit, setEdit] = useState<Post>(),
    [makeCircle, setMakeCircle] = useState(false);
  const [reply, setReply] = useState(''),
    [curate, setCurate] = useState(false),
    [shared, setShared] = useState(false),
    [tag, setTag] = useState('');
  const circles = useRemote<{ items: Circle[] }>(
    '/social/circles?q=' + encodeURIComponent(feed === 'circle' ? q : ''),
    tick,
  );
  const circle = circles?.value?.items.find((c) => c.id === circleId),
    list = useRemote<{ items: Post[] }>(
      feed === 'circle' && !circleId
        ? null
        : '/social/posts?' +
            new URLSearchParams({
              feed,
              q,
              ...(tag ? { tag } : {}),
              ...(circleId ? { circle: circleId } : {}),
            }),
      tick,
    );
  const item = useRemote<Post>(postId ? '/social/posts/' + postId : null, tick),
    p = item?.value;
  const [members, setMembers] = useState(false),
    roster = useRemote<{
      items: { id: string; display_name: string; state: string; role: string; muted: boolean }[];
    }>(circle && members ? '/social/circles/' + circle.id + '/members' : null, tick);
  const select = (id: string) => {
    setPost(id);
    setCompose(false);
    setReply('');
    setCurate(false);
    setShared(false);
  };
  const circleAction = (b: unknown) =>
    run(async () => {
      await send('POST', '/circles/' + circleId + '/manage', b);
    });
  const reaction = (p: Post, kind: string, enabled: boolean) =>
    run(async () => {
      await send('PUT', '/posts/' + p.id + '/reactions', { kind, enabled });
    });
  const feedItems = list?.value?.items ?? [];
  return (
    <section className="community-columns">
      <div className="community-side">
        <div className="community-line">
          <select
            aria-label={t('内容范围')}
            value={feed}
            onChange={(e) => {
              setFeed(e.target.value);
              setCircle('');
              select('');
            }}
          >
            {feedLabels.map(([v, name]) => (
              <option key={v} value={v}>
                {t(name)}
              </option>
            ))}
          </select>
          <button
            className="button button-primary"
            onClick={() => {
              setEdit(undefined);
              setCompose(true);
              setPost('');
            }}
          >
            {t('发布')}
          </button>
        </div>
        <input
          type="search"
          aria-label={t('搜索作品或社群')}
          placeholder={t('搜索作品或社群')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {tag && <button onClick={() => setTag('')}>#{tag} ×</button>}
        {feed === 'circle' && (
          <>
            <button onClick={() => setMakeCircle(!makeCircle)}>{t('创建社群')}</button>
            {makeCircle && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  void run(async () => {
                    const c = await send<{ id: string }>('POST', '/circles', {
                      name: d.get('name'),
                      description: d.get('description'),
                      rules: d.get('rules'),
                      joinPolicy: d.get('policy'),
                      discoverable: d.has('discoverable'),
                    });
                    setCircle(c.id);
                    setMakeCircle(false);
                  });
                }}
              >
                <label>
                  {t('社群名称')}
                  <input required name="name" />
                </label>
                <label>
                  {t('简介')}
                  <input name="description" />
                </label>
                <label>
                  {t('社群规则')}
                  <textarea name="rules" />
                </label>
                <select name="policy" aria-label={t('入群条件')}>
                  <option value="open">{t('自由加入')}</option>
                  <option value="approval">{t('申请加入')}</option>
                  <option value="invite">{t('仅限邀请')}</option>
                </select>
                <label className="community-check">
                  <input type="checkbox" name="discoverable" defaultChecked />
                  {t('公开展示社群')}
                </label>
                <button>{t('创建')}</button>
              </form>
            )}
            {circles?.value?.items.map((c) => (
              <button
                className={'community-item ' + (circleId === c.id ? 'selected' : '')}
                key={c.id}
                onClick={() => {
                  setCircle(c.id);
                  select('');
                  setMembers(false);
                }}
              >
                <strong>{c.name}</strong>
                <small>
                  {c.members} {t('成员')}
                </small>
              </button>
            ))}
          </>
        )}
        {list?.error && <p role="alert">{list.error}</p>}
        {feedItems.map((x) => (
          <button
            key={x.id}
            className={'community-item ' + (postId === x.id ? 'selected' : '')}
            onClick={() => select(x.id)}
          >
            <strong>
              {x.pinned ? '↑ ' : ''}
              {x.title || x.body.slice(0, 50)}
            </strong>
            <small>
              {x.display_name} · {x.likes} {t('赞')}
            </small>
          </button>
        ))}
        {list?.value && !feedItems.length && <p className="community-empty">{t('暂无内容')}</p>}
      </div>
      <div className="community-main">
        {compose ? (
          <Publish
            key={edit?.id ?? 'new'}
            edit={edit}
            mode={feed}
            initialSource={initialSource}
            sources={sources}
            book={book}
            circle={circleId}
            run={run}
            onDone={(id) => {
              setCompose(false);
              setEdit(undefined);
              setFeed('mine');
              select(id);
            }}
            onCancel={() => setCompose(false)}
          />
        ) : p ? (
          <article className="community-detail">
            <header>
              <div className="community-line">
                <button className="text-button" onClick={() => onProfile(p.author)}>
                  {p.display_name}
                </button>
                <small>
                  {t(
                    (
                      { draft: '草稿', published: '已发布', withdrawn: '已撤回' } as Record<
                        string,
                        string
                      >
                    )[p.state] ?? p.state,
                  )}
                </small>
              </div>
              <h3>{p.title || t('朋友圈动态')}</h3>
            </header>
            <p className="community-prose">{p.body}</p>
            {p.media.map((m) => (
              <img
                key={m}
                loading="lazy"
                className="community-photo"
                alt={p.title}
                src={'/v1/social/posts/' + p.id + '/media/' + m}
              />
            ))}
            <div className="community-line">
              {p.tags.map((tag) => (
                <button
                  key={tag}
                  className="text-button"
                  onClick={() => {
                    setTag(tag);
                    select('');
                  }}
                >
                  {'#' + tag}
                </button>
              ))}
            </div>
            {p.source &&
              (p.source.available ? (
                <button onClick={() => onSource(p.source as Source)}>
                  {p.source.title} · V{p.source.version}
                </button>
              ) : (
                <small>{t('引用已不可访问')}</small>
              ))}
            {p.featured && (
              <small>
                {t('精选')} · {p.feature_reason}
              </small>
            )}
            {p.state === 'published' && (
              <div className="community-line">
                <button aria-pressed={p.liked} onClick={() => void reaction(p, 'like', !p.liked)}>
                  {t('赞')} {p.likes}
                </button>
                <button
                  aria-pressed={p.bookmarked}
                  onClick={() => void reaction(p, 'bookmark', !p.bookmarked)}
                >
                  {t(p.bookmarked ? '取消收藏' : '收藏')}
                </button>
                <button
                  aria-pressed={p.subscribed}
                  onClick={() => void reaction(p, 'subscribe', !p.subscribed)}
                >
                  {t(p.subscribed ? '取消订阅' : '订阅')}
                </button>
                <button onClick={() => setShared(!shared)}>{t('分享作品卡')}</button>
              </div>
            )}
            {shared && (
              <input
                readOnly
                aria-label={t('作品链接')}
                onFocus={(e) => e.target.select()}
                value={location.origin + location.pathname + '#/studio?post=' + p.id}
              />
            )}
            {p.author === actor && p.state !== 'withdrawn' ? (
              <div className="community-line">
                <button
                  className="text-button"
                  onClick={() => {
                    setEdit(p);
                    setCompose(true);
                  }}
                >
                  {t('编辑发布内容')}
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    if (confirm(t('确认撤回发布？')))
                      void run(async () => {
                        await send('DELETE', '/posts/' + p.id, { expectedVersion: p.version });
                        setPost('');
                      });
                  }}
                >
                  {t('撤回发布')}
                </button>
              </div>
            ) : (
              p.author !== actor && (
                <div className="community-line">
                  <button className="text-button" onClick={() => onReport('post', p.id)}>
                    {t('举报')}
                  </button>
                  <button
                    className="text-button"
                    onClick={() =>
                      void run(async () => {
                        await send('PUT', '/me/discovery', {
                          kind: 'post',
                          value: p.id,
                          hide: true,
                        });
                        select('');
                      })
                    }
                  >
                    {t('减少此类作品')}
                  </button>
                </div>
              )
            )}
            {circle &&
              circle.id === p.circle_id &&
              ['owner', 'moderator'].includes(circle.role ?? '') && (
                <>
                  <button onClick={() => setCurate(!curate)}>{t('管理精选与置顶')}</button>
                  {curate && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const d = new FormData(e.currentTarget);
                        void circleAction({
                          action: 'curate',
                          post: p.id,
                          pin: d.has('pin'),
                          feature: d.has('feature'),
                          reason: d.get('reason'),
                        });
                      }}
                    >
                      <label className="community-check">
                        <input type="checkbox" name="pin" defaultChecked={p.pinned} />
                        {t('置顶')}
                      </label>
                      <label className="community-check">
                        <input type="checkbox" name="feature" defaultChecked={p.featured} />
                        {t('精选')}
                      </label>
                      <input
                        name="reason"
                        aria-label={t('精选理由')}
                        defaultValue={p.feature_reason}
                      />
                      <button>{t('保存')}</button>
                    </form>
                  )}
                </>
              )}
            {p.replies?.map((c) => (
              <div className={'community-comment ' + (c.parent ? 'reply' : '')} key={c.id}>
                <small>
                  {c.display_name}
                  {c.parent ? ' · ' + t('回复') : ''}
                </small>
                <p>{c.hidden ? t('内容已移除') : c.body}</p>
                {!c.hidden && (
                  <div className="community-line">
                    <button className="text-button" onClick={() => setReply(c.id)}>
                      {t('回复')}
                    </button>
                    {c.author === actor ? (
                      <button
                        onClick={() =>
                          void run(async () => {
                            await send('DELETE', '/posts/' + p.id + '/comments/' + c.id);
                          })
                        }
                      >
                        {t('删除')}
                      </button>
                    ) : (
                      <button onClick={() => onReport('comment', c.id, p.id)}>{t('举报')}</button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {p.comments !== 'closed' && p.state === 'published' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    body = new FormData(form).get('body');
                  void run(async () => {
                    await send('POST', '/posts/' + p.id + '/comments', {
                      body,
                      key: secureUuid(),
                      parent: reply || undefined,
                    });
                    form.reset();
                    setReply('');
                  });
                }}
              >
                {reply && (
                  <button type="button" onClick={() => setReply('')}>
                    {t('取消回复')}
                  </button>
                )}
                <label>
                  {t('评论')}
                  <textarea required name="body" maxLength={2400} />
                </label>
                <button>{t('发表评论')}</button>
              </form>
            )}
          </article>
        ) : item?.error ? (
          <p role="alert">{item.error}</p>
        ) : circle && feed === 'circle' ? (
          <article className="community-detail">
            <h3>{circle.name}</h3>
            <p>{circle.description}</p>
            <p>{circle.rules}</p>
            {circle.state !== 'active' ? (
              <button
                disabled={circle.state === 'pending'}
                onClick={() => void circleAction({ action: 'join' })}
              >
                {t(circle.state === 'pending' ? '等待审核' : '加入社群')}
              </button>
            ) : (
              <div className="community-line">
                <button onClick={() => setMembers(!members)}>{t('社群成员')}</button>
                {circle.role !== 'owner' && (
                  <button onClick={() => void circleAction({ action: 'leave' })}>
                    {t('退出社群')}
                  </button>
                )}
              </div>
            )}
            {members &&
              roster?.value?.items.map((m) => (
                <div className="community-line" key={m.id}>
                  <button className="text-button" onClick={() => onProfile(m.id)}>
                    {m.display_name}
                  </button>
                  {circle.role !== 'member' &&
                    m.id !== actor &&
                    m.role !== 'owner' &&
                    (m.state === 'pending'
                      ? ['accept', 'decline']
                      : m.state === 'active'
                        ? [
                            m.muted ? 'unmute' : 'mute',
                            'remove',
                            ...(circle.role === 'owner'
                              ? [m.role === 'moderator' ? 'member' : 'moderator']
                              : []),
                          ]
                        : []
                    ).map((a) => (
                      <button
                        key={a}
                        onClick={() =>
                          void circleAction({ action: 'member', target: m.id, change: a })
                        }
                      >
                        {t(
                          (
                            {
                              accept: '接受',
                              decline: '拒绝',
                              mute: '禁言',
                              unmute: '解除禁言',
                              remove: '移除',
                              moderator: '设为版主',
                              member: '撤销版主',
                            } as Record<string, string>
                          )[a]!,
                        )}
                      </button>
                    ))}
                </div>
              ))}
            {circle.role && circle.role !== 'member' && book && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const target = new FormData(e.currentTarget).get('target');
                  void circleAction({ action: 'member', target, change: 'invite' });
                }}
              >
                <select name="target" aria-label={t('邀请好友')}>
                  {book.items.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.nickname || m.display_name}
                    </option>
                  ))}
                </select>
                <button disabled={!book.items.length}>{t('邀请好友')}</button>
              </form>
            )}
          </article>
        ) : (
          <p className="community-empty">{t('选择作品查看内容')}</p>
        )}
      </div>
    </section>
  );
}
function Publish({
  edit,
  mode,
  book,
  sources,
  initialSource,
  circle,
  run,
  onDone,
  onCancel,
}: {
  edit?: Post;
  initialSource?: Source;
  mode: string;
  book?: ContactBook;
  sources: Source[];
  circle: string;
  run: Action;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState(
      edit?.kind ?? (mode === 'moments' ? 'moment' : mode === 'circle' ? 'topic' : 'work'),
    ),
    [aud, setAud] = useState(
      edit?.audience ?? (mode === 'moments' ? 'friends' : mode === 'circle' ? 'circle' : 'public'),
    );
  const [sourceId, setSourceId] = useState(edit?.source?.id ?? initialSource?.id ?? ''),
    [bodyText, setBodyText] = useState(edit?.body ?? ''),
    [cover, setCover] = useState<File>(),
    [coverUrl, setCoverUrl] = useState('');
  const chosen = sources.find((s) => s.id === sourceId),
    pinned = edit?.source?.available ? edit.source : initialSource;
  const source =
      pinned?.id === sourceId && pinned.kind && pinned.version
        ? { ...chosen, kind: pinned.kind, id: sourceId, version: pinned.version }
        : chosen,
    snapshot = useRemote<{
      kind: string;
      title: string;
      version: number;
      render?: string;
      excerpt?: string;
    }>(
      source
        ? '/social/publication-source?' +
            new URLSearchParams({
              kind: source.kind,
              id: source.id,
              version: String(source.version),
            })
        : null,
    );
  useEffect(() => {
    if (!cover) {
      setCoverUrl('');
      return;
    }
    const url = URL.createObjectURL(cover);
    setCoverUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [cover]);
  const [files, setFiles] = useState<File[]>([]),
    [key] = useState(secureUuid),
    [progress, setProgress] = useState(0);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget,
          d = new FormData(form),
          state = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? 'published';
        void run(async () => {
          const media = [...(edit?.media ?? [])];
          for (const file of cover ? [cover, ...files] : files)
            media.push(await upload(file, setProgress));
          const src =
            source ?? (edit?.source?.available && sourceId === edit.source.id ? edit.source : null);
          const body = {
            kind,
            title: d.get('title'),
            body: d.get('body'),
            tags: String(d.get('tags') ?? '')
              .split(/[，,]/)
              .map((s) => s.trim())
              .filter(Boolean),
            audience: aud,
            included: aud === 'selected' ? d.getAll('included') : [],
            excluded: kind === 'moment' ? d.getAll('excluded') : [],
            circle: kind === 'topic' ? edit?.circle_id || circle : null,
            media,
            comments: d.get('comments'),
            state,
            source: src ? { kind: src.kind, id: src.id, version: src.version } : null,
          };
          const r = await send<{ id: string }>(
            edit ? 'PUT' : 'POST',
            '/posts' + (edit ? '/' + edit.id : ''),
            { ...body, ...(edit ? { expectedVersion: edit.version } : { key }) },
          );
          onDone(r.id);
        });
      }}
    >
      <h3>{t(edit ? '编辑发布内容' : '发布内容')}</h3>
      <label>
        {t('类型')}
        <select
          value={kind}
          disabled={!!edit}
          onChange={(e) => {
            setKind(e.target.value);
            setAud(
              e.target.value === 'moment'
                ? 'friends'
                : e.target.value === 'topic'
                  ? 'circle'
                  : 'public',
            );
          }}
        >
          <option value="work">{t('作品')}</option>
          <option value="moment">{t('朋友圈动态')}</option>
          {(circle || edit?.circle_id) && <option value="topic">{t('主题帖')}</option>}
        </select>
      </label>
      <label>
        {t('标题')}
        <input name="title" maxLength={120} defaultValue={edit?.title} />
      </label>
      <label>
        {t('正文')}
        <textarea
          name="body"
          maxLength={20000}
          value={bodyText}
          onChange={(e) => setBodyText(e.target.value)}
        />
      </label>
      <label>
        {t('标签')}
        <input name="tags" defaultValue={edit?.tags.join('，')} />
      </label>
      <label>
        {t('可见范围')}
        <select value={aud} onChange={(e) => setAud(e.target.value)}>
          {(kind === 'moment'
            ? ['friends', 'selected', 'self']
            : kind === 'topic'
              ? ['circle', 'public', 'self']
              : ['public', 'friends', 'selected', 'self']
          ).map((v) => (
            <option key={v} value={v}>
              {t(
                (
                  {
                    friends: '好友',
                    selected: '指定好友',
                    self: '仅自己',
                    public: '公开',
                    circle: '社群成员',
                  } as Record<string, string>
                )[v]!,
              )}
            </option>
          ))}
        </select>
      </label>
      {(aud === 'selected' || kind === 'moment') && book?.items.length !== 0 && (
        <fieldset>
          <legend>{t('可见好友设置')}</legend>
          {book?.items.map((m) => (
            <div className="community-line" key={m.id}>
              {m.nickname || m.display_name}
              {aud === 'selected' && (
                <label>
                  <input
                    name="included"
                    type="checkbox"
                    value={m.id}
                    defaultChecked={edit?.included?.includes(m.id)}
                  />
                  {t('可见')}
                </label>
              )}
              {kind === 'moment' && (
                <label>
                  <input
                    name="excluded"
                    type="checkbox"
                    value={m.id}
                    defaultChecked={edit?.excluded?.includes(m.id)}
                  />
                  {t('排除')}
                </label>
              )}
            </div>
          ))}
        </fieldset>
      )}
      <label>
        {t('评论权限')}
        <select name="comments" defaultValue={edit?.comments ?? 'readers'}>
          <option value="readers">{t('可见者可评论')}</option>
          <option value="friends">{t('仅好友可评论')}</option>
          <option value="closed">{t('关闭评论')}</option>
        </select>
      </label>
      {sources.length > 0 && (
        <label>
          {t('关联原作品')}
          <select
            name="source"
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.target.value);
              setCover(undefined);
            }}
          >
            <option value="">{t('无')}</option>
            {sources.map((s) => (
              <option value={s.id} key={s.id}>
                {s.title} · V{s.version}
              </option>
            ))}
          </select>
        </label>
      )}
      {initialSource && !sources.some((s) => s.id === initialSource.id) && (
        <small>{t('正在读取所选版本')}</small>
      )}
      {snapshot?.error && <p role="alert">{snapshot.error}</p>}
      {snapshot?.value && (
        <section className="community-card">
          <strong>
            {snapshot.value.title} · V{snapshot.value.version}
          </strong>
          {snapshot.value.excerpt && (
            <>
              <p className="community-prose">{snapshot.value.excerpt}</p>
              <button type="button" onClick={() => setBodyText(snapshot.value?.excerpt ?? '')}>
                {t('采用版本摘录')}
              </button>
            </>
          )}
          {snapshot.value.render && (
            <button
              type="button"
              onClick={() =>
                void run(async () => {
                  const path = snapshot.value!.render!;
                  const info = await api<{ available: boolean }>(path + '-info');
                  if (!info.available) throw Error(t('此版本无法生成封面'));
                  const response = await fetch(path, { credentials: 'same-origin' });
                  if (!response.ok) throw Error(t('此版本无法生成封面'));
                  const blob = await response.blob();
                  if (blob.size > 12 * 1024 * 1024) throw Error(t('图片过大'));
                  setCover(
                    new File([blob], 'cover-v' + source!.version + '.png', { type: 'image/png' }),
                  );
                })
              }
            >
              {t('采用此版本的图片作为封面')}
            </button>
          )}
          {coverUrl && <img className="community-photo" alt={t('封面预览')} src={coverUrl} />}
        </section>
      )}
      <label className="community-upload">
        {t('添加图片')}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          onChange={(e) =>
            setFiles(
              Array.from(e.target.files ?? []).slice(
                0,
                9 - (edit?.media.length ?? 0) - (cover ? 1 : 0),
              ),
            )
          }
        />
      </label>
      {files.length > 0 && (
        <small>
          {files.map((f) => f.name).join('、')} {progress > 0 ? progress + '%' : ''}
        </small>
      )}
      <div className="community-line">
        <button className="button button-primary" value="published">
          {t('发布')}
        </button>
        <button value="draft">{t('存为草稿')}</button>
        <button type="button" className="text-button" onClick={onCancel}>
          {t('取消')}
        </button>
      </div>
    </form>
  );
}
