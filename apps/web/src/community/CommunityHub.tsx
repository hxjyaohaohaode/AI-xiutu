import { useEffect, useState } from 'react';
import { ChatCircleDots, UsersThree, Compass, Briefcase, UserCircle } from '@phosphor-icons/react';
import { Modal } from '../components/Ui';
import { api, jsonRequest } from '../lib/api';
import { t } from '../i18n';
import type { Space } from '../lib/types';
import { TEAM_VOICE_MAX_MEMBERS } from '@ai-xiutu/contracts';
import { useRemote, useAction, send, type Room, type Source, type ContactBook } from './model';
import { ChatRoom } from './ChatRoom';
import { People, ProfileEditor } from './People';
import { Feed } from './Feed';
import { Crews } from './Crews';
import './community.css';
import type { SocialEntry } from './entry';
function PublicCard({ post, onAuth }: { post: string; onAuth: () => void }) {
  const row = useRemote<import('./model').Post>('/social/posts/' + post, 0, 6000),
    p = row?.value;
  return (
    <article className="community-detail">
      {p ? (
        <>
          <small>{p.display_name}</small>
          <h3>{p.title}</h3>
          <p className="community-prose">{p.body}</p>
          {p.media.map((id) => (
            <img
              alt={p.title}
              key={id}
              className="community-photo"
              src={'/v1/social/posts/' + p.id + '/media/' + id}
            />
          ))}
          <small>
            {p.likes} {t('赞')}
          </small>
        </>
      ) : (
        <p role="status">{row?.error ?? t('正在加载…')}</p>
      )}
      <button onClick={onAuth}>{t('登录')}</button>
    </article>
  );
}
const tabs = [
  ['chat', '消息', ChatCircleDots],
  ['people', '联系人', UsersThree],
  ['feed', '社区', Compass],
  ['crew', '组队', Briefcase],
  ['me', '我的主页', UserCircle],
] as const;
type Tab = (typeof tabs)[number][0];
export function CommunityHub({
  actor,
  operator,
  spaces,
  projectId,
  artworks,
  entry,
  onSource,
  onCall,
  onAuth,
  onClose,
}: {
  actor?: string;
  operator: boolean;
  spaces: Space[];
  projectId?: string;
  artworks: Source[];
  entry: SocialEntry | null;
  onSource: (s: Source) => void;
  onCall: (preset: { spaceId: string; members: string[]; originRoom: string }) => void;
  onAuth: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(
      entry?.post || entry?.publish ? 'feed' : entry?.person ? 'people' : 'chat',
    ),
    [room, setRoom] = useState(entry?.room ?? ''),
    [person, setPerson] = useState(entry?.person ?? ''),
    [post, setPost] = useState(entry?.post ?? ''),
    [circle, setCircle] = useState('');
  const [creating, setCreating] = useState(false),
    [archived, setArchived] = useState(false),
    [groupInvite, setGroupInvite] = useState(entry?.invite ?? '');
  const { tick, run, busy, error } = useAction(),
    book = useRemote<ContactBook>(actor ? '/social/contacts' : null, tick, 7000),
    rooms = useRemote<{ items: Room[] }>(actor ? '/social/rooms' : null, tick, 4000);
  const docs = useRemote<{ documents: { id: string; title: string; version: number }[] }>(
    actor && projectId ? '/projects/' + projectId + '/documents' : null,
    tick,
  );
  const sources: Source[] = [
    ...artworks,
    ...(docs?.value?.documents ?? []).map((d) => ({ ...d, kind: 'document' as const, projectId })),
  ];
  const [invitation, setInvitation] = useState<{
    token: string;
    title?: string;
    inviter?: string;
    expired?: boolean;
  }>();
  useEffect(() => {
    if (!groupInvite || !actor) return;
    const controller = new AbortController();
    void api<{ title: string; inviter: string }>('/social/invitation-preview', {
      ...jsonRequest('POST', { token: groupInvite }),
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setInvitation({ token: groupInvite, ...value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setInvitation({ token: groupInvite, expired: true });
      });
    return () => controller.abort();
  }, [groupInvite, actor]);
  const currentInvite = invitation?.token === groupInvite ? invitation : undefined;
  const [report, setReport] = useState<{ kind: string; id: string; context?: string }>(),
    [receipt, setReceipt] = useState('');
  const [preview, setPreview] = useState<{
    target: typeof report;
    excerpt: string;
    evidenceHash: string;
  }>();
  useEffect(() => {
    if (!report) return;
    const controller = new AbortController();
    void api<{ excerpt: string; evidenceHash: string }>('/social/report-preview', {
      ...jsonRequest('POST', { kind: report.kind, target: report.id, context: report.context }),
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setPreview({ target: report, ...result });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [report]);
  const evidence = report && preview?.target === report ? preview : undefined;
  const [callOptions, setCallOptions] = useState<
      { id: string; name: string; members: { userId: string; displayName: string }[] }[] | null
    >(null),
    [callTeam, setCallTeam] = useState(''),
    [callees, setCallees] = useState<string[]>([]);
  function openRoom(id: string) {
    setRoom(id);
    setTab('chat');
    setCreating(false);
  }
  function openPerson(id: string) {
    setPerson(id);
    setTab('people');
  }
  function openPost(id: string) {
    setPost(id);
    setTab('feed');
  }
  function reportContent(kind: string, id: string, context?: string) {
    setReceipt('');
    setReport({ kind, id, context });
  }
  const [callRoom, setCallRoom] = useState('');
  const [callError, setCallError] = useState('');
  useEffect(() => {
    if (!callRoom || callRoom !== room || tab !== 'chat') return;
    const controller = new AbortController();
    setCallError('');
    void api<{ items: NonNullable<typeof callOptions> }>(
      '/social/rooms/' + callRoom + '/call-members',
      { signal: controller.signal },
    )
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        setCallOptions(items);
        setCallTeam(items[0]?.id ?? '');
        setCallees(
          (items[0]?.members ?? []).slice(0, TEAM_VOICE_MAX_MEMBERS - 1).map((m) => m.userId),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setCallError(t('暂时无法载入通话成员'));
      });
    return () => controller.abort();
  }, [callRoom, room, tab]);
  return (
    <Modal title={t('消息与协作')} onClose={onClose} wide className="community-hub">
      {!actor ? (
        entry?.post ? (
          <PublicCard post={entry.post} onAuth={onAuth} />
        ) : (
          <div className="community-detail">
            <p>{t('登录后打开会话和个人主页')}</p>
            <button className="button button-primary" onClick={onAuth}>
              {t('登录')}
            </button>
          </div>
        )
      ) : (
        <>
          <nav className="community-tabs" aria-label={t('协作导航')}>
            {tabs.map(([value, label, Icon]) => (
              <button
                key={value}
                aria-pressed={tab === value}
                onClick={() => {
                  setTab(value);
                  setReport(undefined);
                  setReceipt('');
                  setCallOptions(null);
                  setCallRoom('');
                }}
              >
                <Icon size={18} />
                <span>{t(label)}</span>
              </button>
            ))}
          </nav>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          {receipt && (
            <p role="status">
              {t('举报回执')} · {receipt}
            </p>
          )}
          {report && (
            <form
              className="community-card"
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                void run(async () => {
                  const r = await send<{ id: string }>('POST', '/reports', {
                    kind: report.kind,
                    target: report.id,
                    context: report.context,
                    category: d.get('category'),
                    reason: d.get('reason'),
                    includeContent: d.has('include'),
                    evidenceHash: d.has('include') ? evidence?.evidenceHash : undefined,
                  });
                  setReceipt(r.id);
                  setReport(undefined);
                });
              }}
            >
              <h3>{t('举报所选内容')}</h3>
              <label>
                {t('举报类型')}
                <select name="category">
                  {[
                    ['harassment', '骚扰'],
                    ['privacy', '隐私'],
                    ['spam', '垃圾内容'],
                    ['copyright', '版权'],
                    ['other', '其他'],
                  ].map(([k, v]) => (
                    <option key={k} value={k}>
                      {t(v!)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('举报理由')}
                <textarea name="reason" required minLength={2} maxLength={1200} />
              </label>
              <label className="community-check">
                <input type="checkbox" name="include" disabled={!evidence} />
                {t('附上这一条内容作为证据')}
              </label>
              {evidence && <blockquote className="community-prose">{evidence.excerpt}</blockquote>}
              <div className="community-line">
                <button>{t('提交举报')}</button>
                <button type="button" onClick={() => setReport(undefined)}>
                  {t('取消')}
                </button>
              </div>
            </form>
          )}
          {callRoom === room && tab === 'chat' && !!callRoom && !callOptions && (
            <p role="status">
              {callError || t('正在加载…')}
              {callError && <button onClick={() => setCallRoom('')}>{t('取消')}</button>}
            </p>
          )}
          {callRoom === room && tab === 'chat' && callOptions && (
            <section className="community-card">
              <h3>{t('邀请会话成员通话')}</h3>
              {callOptions.length ? (
                <>
                  <select
                    aria-label={t('选择团队')}
                    value={callTeam}
                    onChange={(e) => {
                      setCallTeam(e.target.value);
                      setCallees([]);
                    }}
                  >
                    {callOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {callOptions
                    .find((s) => s.id === callTeam)
                    ?.members.map((m) => (
                      <label className="community-check" key={m.userId}>
                        <input
                          type="checkbox"
                          checked={callees.includes(m.userId)}
                          disabled={
                            !callees.includes(m.userId) &&
                            callees.length >= TEAM_VOICE_MAX_MEMBERS - 1
                          }
                          onChange={(e) =>
                            setCallees(
                              e.target.checked
                                ? [...callees, m.userId]
                                : callees.filter((x) => x !== m.userId),
                            )
                          }
                        />
                        {m.displayName}
                      </label>
                    ))}
                  <button
                    disabled={!callees.length}
                    onClick={() =>
                      onCall({ spaceId: callTeam, members: callees, originRoom: room })
                    }
                  >
                    {t('打开通话')}
                  </button>
                </>
              ) : (
                <p>{t('会话成员需要加入同一团队才能通话')}</p>
              )}
              <button
                className="text-button"
                onClick={() => {
                  setCallOptions(null);
                  setCallRoom('');
                }}
              >
                {t('取消')}
              </button>
            </section>
          )}
          <div aria-busy={busy} className="community-body">
            {tab === 'chat' && (
              <>
                {!room ? (
                  <section className="community-detail">
                    <div className="community-line">
                      <h3>{t('会话列表')}</h3>
                      <button onClick={() => setCreating(!creating)}>{t('新建群聊')}</button>
                      {projectId && (
                        <button
                          onClick={() =>
                            void run(async () => {
                              const r = await api<{ id: string }>(
                                '/projects/' + projectId + '/discussion',
                                { method: 'PUT', body: '{}' },
                              );
                              openRoom(r.id);
                            })
                          }
                        >
                          {t('当前项目讨论')}
                        </button>
                      )}
                      <button className="text-button" onClick={() => setArchived(!archived)}>
                        {t(archived ? '返回收件箱' : '已归档')}
                      </button>
                      <button className="text-button" onClick={() => setTab('people')}>
                        {t('发起私聊')}
                      </button>
                    </div>
                    {creating && (
                      <form
                        className="community-card"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const d = new FormData(e.currentTarget);
                          void run(async () => {
                            const r = await send<{ id: string }>('POST', '/rooms', {
                              kind: 'group',
                              title: d.get('title'),
                              members: d.getAll('member'),
                            });
                            openRoom(r.id);
                          });
                        }}
                      >
                        <label>
                          {t('群名称')}
                          <input name="title" required maxLength={120} />
                        </label>
                        {book?.value?.items.map((m) => (
                          <label className="community-check" key={m.id}>
                            <input name="member" value={m.id} type="checkbox" />
                            {m.nickname || m.display_name}
                          </label>
                        ))}
                        <button>{t('创建群聊')}</button>
                      </form>
                    )}
                    {groupInvite && (
                      <div className="community-card">
                        <b>{currentInvite?.title || t('群聊邀请')}</b>
                        {currentInvite?.inviter && (
                          <p>
                            {t('邀请人')} · {currentInvite.inviter}
                          </p>
                        )}
                        {currentInvite?.expired && <p role="status">{t('暂时无法打开该邀请')}</p>}
                        <div className="community-line">
                          <button
                            disabled={!currentInvite?.title}
                            onClick={() =>
                              void run(async () => {
                                const r = await send<{ id: string }>('POST', '/join-link', {
                                  token: groupInvite,
                                });
                                setGroupInvite('');
                                history.replaceState(history.state, '', '#/studio');
                                openRoom(r.id);
                              })
                            }
                          >
                            {t('接受邀请并入群')}
                          </button>
                          <button onClick={() => setGroupInvite('')}>{t('忽略')}</button>
                        </div>
                      </div>
                    )}
                    {rooms?.error && <p role="alert">{rooms.error}</p>}
                    {rooms?.value?.items
                      .filter((r) => r.archived === archived)
                      .map((r) => (
                        <div className="community-item" key={r.id}>
                          {r.status === 'invited' ? (
                            <>
                              <strong>{r.title}</strong>
                              <div className="community-line">
                                {[true, false].map((a) => (
                                  <button
                                    key={String(a)}
                                    onClick={() =>
                                      void run(async () => {
                                        await send('POST', '/rooms/' + r.id + '/respond', {
                                          accept: a,
                                        });
                                        if (a) openRoom(r.id);
                                      })
                                    }
                                  >
                                    {t(a ? '接受群邀请' : '拒绝群邀请')}
                                  </button>
                                ))}
                              </div>
                            </>
                          ) : (
                            <button className="community-rowbutton" onClick={() => openRoom(r.id)}>
                              <strong>{r.title}</strong>
                              <small>
                                {t(
                                  r.kind === 'dm'
                                    ? '私聊'
                                    : r.kind === 'project'
                                      ? '项目群'
                                      : '群聊',
                                )}
                                {r.unread ? ' · ' + r.unread + ' ' + t('未读') : ''}
                              </small>
                            </button>
                          )}
                        </div>
                      ))}
                    {rooms?.value && !rooms.value.items.some((r) => r.archived === archived) && (
                      <p className="community-empty">{t('暂无会话')}</p>
                    )}
                  </section>
                ) : (
                  <ChatRoom
                    key={room}
                    id={room}
                    actor={actor}
                    tick={tick}
                    run={run}
                    contacts={book?.value}
                    sources={sources}
                    onSource={onSource}
                    onCall={() => {
                      setCallOptions(null);
                      setCallRoom(room);
                    }}
                    onProfile={openPerson}
                    onReport={reportContent}
                    onBack={() => setRoom('')}
                  />
                )}
              </>
            )}
            {tab === 'people' && (
              <People
                actor={actor}
                tick={tick}
                run={run}
                book={book?.value}
                spaces={spaces}
                target={person}
                onTarget={openPerson}
                onRoom={openRoom}
                onPost={openPost}
                onReport={reportContent}
                onCircle={(id) => {
                  setCircle(id);
                  setPost('');
                  setTab('feed');
                }}
              />
            )}
            {tab === 'feed' && (
              <Feed
                initialSource={entry?.publish}
                actor={actor}
                tick={tick}
                run={run}
                book={book?.value}
                sources={sources}
                postId={post}
                setPost={setPost}
                circleId={circle}
                setCircle={setCircle}
                onProfile={openPerson}
                onReport={reportContent}
                onSource={onSource}
              />
            )}
            {tab === 'crew' && (
              <Crews
                actor={actor}
                tick={tick}
                run={run}
                sources={sources}
                onPost={openPost}
                onProfile={openPerson}
                onReport={reportContent}
                onRoom={openRoom}
              />
            )}
            {tab === 'me' && <ProfileEditor tick={tick} run={run} operator={operator} />}
          </div>
        </>
      )}
    </Modal>
  );
}
