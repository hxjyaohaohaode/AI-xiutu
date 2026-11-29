import { useEffect, useRef, useState } from 'react';
import {
  ChatCircleDots,
  PaperPlaneTilt,
  Paperclip,
  Phone,
  Microphone,
} from '@phosphor-icons/react';
import { t } from '../i18n';
import { Materials } from './Materials';
import { secureUuid } from '../lib/uuid';
import {
  send,
  upload,
  useRemote,
  type Action,
  type ContactBook,
  type Message,
  type RoomDetail,
  type Source,
} from './model';

export function ChatRoom({
  id,
  actor,
  tick,
  run,
  contacts,
  sources,
  onSource,
  onCall,
  onProfile,
  onReport,
  onBack,
}: {
  id: string;
  actor: string;
  tick: number;
  run: Action;
  contacts: ContactBook | undefined;
  sources: Source[];
  onSource: (source: Source) => void;
  onCall: () => void;
  onProfile: (target: string) => void;
  onReport: (kind: string, target: string, context?: string) => void;
  onBack: () => void;
}) {
  const path = '/rooms/' + id,
    remote = useRemote<RoomDetail>('/social' + path, tick, 4000),
    room = remote?.value;
  const [search, setSearch] = useState(''),
    [day, setDay] = useState(''),
    [calendar, setCalendar] = useState<'day' | 'month'>('day'),
    [sender, setSender] = useState(''),
    [media, setMedia] = useState(''),
    [anchor, setAnchor] = useState(''),
    [thread, setThread] = useState(''),
    [pages, setPages] = useState<number[]>([]);
  const filtering = Boolean(search || day || sender || media || thread);
  const query = new URLSearchParams(
    anchor
      ? { limit: '31', around: anchor }
      : {
          limit: '60',
          ...(day
            ? { after: String(pages.at(-1) ?? 0) }
            : pages.length
              ? { before: String(pages.at(-1)) }
              : {}),
          ...(search ? { q: search } : {}),
          ...(day
            ? {
                [calendar]: day,
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
              }
            : {}),
          ...(sender ? { sender } : {}),
          ...(media ? { media } : {}),
          ...(thread ? { thread } : {}),
        },
  );
  const history = useRemote<{ items: Message[] }>(
    '/social' + path + '/messages?' + query,
    tick,
    3000,
  );
  const [text, setText] = useState(''),
    [reply, setReply] = useState<Message>(),
    [editing, setEditing] = useState<Message>(),
    [file, setFile] = useState<File>(),
    [progress, setProgress] = useState(0);
  const [refId, setRefId] = useState(''),
    [mention, setMention] = useState(''),
    [settings, setSettings] = useState(false),
    [clear, setClear] = useState(false);
  const [collect, setCollect] = useState(false),
    [selected, setSelected] = useState<string[]>([]);
  const [invite, setInvite] = useState(''),
    [link, setLink] = useState<{ id: string; token: string }>(),
    [control, setControl] = useState(''),
    [notice, setNotice] = useState('');
  const draft = useRef<number | undefined>(undefined),
    dirty = useRef(false),
    request = useRef<{ signature: string; key: string; attachment?: string } | undefined>(
      undefined,
    ),
    lastRead = useRef(0);
  const storeKey = 'community-compose:' + actor + ':' + id;
  const recording = useRef<MediaRecorder | null>(null),
    alive = useRef(true),
    [isRecording, setRecording] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (recording.current?.state === 'recording') recording.current.stop();
    };
  }, []);
  useEffect(() => {
    if (
      !room ||
      dirty.current ||
      (draft.current !== undefined && draft.current >= room.draftVersion)
    )
      return;
    let cached: { text: string; key?: string; signature?: string } | null = null;
    try {
      cached = JSON.parse(sessionStorage.getItem(storeKey) ?? 'null');
    } catch {}
    setText(cached?.text ?? room.draft);
    if (cached) {
      dirty.current = true;
      if (cached.key && cached.signature)
        request.current = { key: cached.key, signature: cached.signature };
    }
    draft.current = room.draftVersion;
  }, [room, storeKey]);
  const last = history?.value?.items.at(-1)?.seq ?? 0;
  useEffect(() => {
    if (pages.length || filtering || anchor || !last || last <= lastRead.current || document.hidden)
      return;
    lastRead.current = last;
    void send('PUT', path + '/personal', { action: 'read', through: last }).catch(() => {
      lastRead.current = 0;
    });
  }, [last, path, filtering, anchor, pages.length]);
  const located = useRef<HTMLElement | null>(null);
  const historyElement = useRef<HTMLDivElement | null>(null);
  const returnTo = useRef('');
  function showContext(id: string, from: string) {
    if (!anchor) returnTo.current = from;
    setAnchor(id);
  }
  useEffect(() => {
    if (anchor || !returnTo.current || !history?.value) return;
    const row = historyElement.current?.querySelector<HTMLElement>(
      '[data-message-id="' + returnTo.current + '"]',
    );
    returnTo.current = '';
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }, [anchor, history?.value]);
  const locatedId = history?.value?.items.find((m) => m.id === anchor)?.id;
  useEffect(() => {
    if (!locatedId) return;
    located.current?.focus({ preventScroll: true });
    located.current?.scrollIntoView({ block: 'nearest' });
  }, [locatedId]);
  function filterBy(set: (s: string) => void, value: string) {
    setPages([]);
    setAnchor('');
    set(value);
  }
  function change(v: string) {
    dirty.current = true;
    setText(v);
    try {
      sessionStorage.setItem(storeKey, JSON.stringify({ text: v }));
    } catch {}
  }
  async function saveDraft() {
    if (!room) return;
    const r = await send<{ version: number }>('PUT', path + '/personal', {
      action: 'draft',
      text,
      expectedVersion: draft.current ?? room.draftVersion,
    });
    draft.current = r.version;
    dirty.current = false;
    sessionStorage.removeItem(storeKey);
    setNotice(t('草稿已保存'));
  }
  async function deliver() {
    if (!room) return;
    if (editing) {
      await send('PATCH', path + '/messages/' + editing.id, {
        action: 'edit',
        body: text,
        expectedVersion: editing.version,
      });
      setEditing(undefined);
    } else {
      const reference = sources.find((s) => s.id === refId),
        payload = {
          body: text,
          replyTo: reply?.id,
          mentions: mention && mention !== 'everyone' ? [mention] : [],
          everyone: mention === 'everyone',
          reference: reference
            ? {
                id: reference.id,
                kind: reference.kind,
                version: reference.version,
                anchor: reference.anchor,
              }
            : undefined,
        };
      const signature = JSON.stringify([payload, file?.name, file?.size, file?.lastModified]);
      if (request.current?.signature !== signature)
        request.current = { key: secureUuid(), signature };
      const attempt = request.current;
      if (!file)
        sessionStorage.setItem(storeKey, JSON.stringify({ text, key: attempt.key, signature }));
      if (file && !attempt.attachment) attempt.attachment = await upload(file, setProgress);
      await send('POST', path + '/messages', {
        ...payload,
        key: attempt.key,
        attachment: attempt.attachment,
      });
    }
    request.current = undefined;
    setText('');
    setReply(undefined);
    setFile(undefined);
    setRefId('');
    setMention('');
    setProgress(0);
    sessionStorage.removeItem(storeKey);
    setNotice('');
    dirty.current = false;
    try {
      const saved = await send<{ version: number }>('PUT', path + '/personal', {
        action: 'draft',
        text: '',
        expectedVersion: draft.current ?? room.draftVersion,
      });
      draft.current = saved.version;
    } catch {
      draft.current = undefined;
      setNotice(t('消息已发送，请查看其他设备的草稿'));
    }
  }
  async function record() {
    if (recording.current?.state === 'recording') {
      recording.current.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw Error(t('当前设备无法录音'));
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus'].find((x) =>
      MediaRecorder.isTypeSupported(x),
    );
    if (!mime) throw Error(t('当前设备无法录音'));
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!alive.current) {
      stream.getTracks().forEach((s) => s.stop());
      return;
    }
    const rec = new MediaRecorder(stream, { mimeType: mime }),
      parts: BlobPart[] = [];
    recording.current = rec;
    const timer = window.setTimeout(() => {
      if (rec.state === 'recording') rec.stop();
    }, 120000);
    rec.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    rec.onstop = () => {
      window.clearTimeout(timer);
      stream.getTracks().forEach((s) => s.stop());
      recording.current = null;
      if (alive.current) {
        setRecording(false);
        setFile(
          new File(parts, 'voice.' + (mime.includes('ogg') ? 'ogg' : 'webm'), { type: mime }),
        );
      }
    };
    rec.start();
    setRecording(true);
  }
  const manage = (body: unknown) =>
    run(async () => {
      await send('POST', path + '/manage', body);
    });
  if (!room) return <p role="status">{remote?.error ?? t('正在加载…')}</p>;
  const items = history?.value?.items ?? [];
  return (
    <section className="community-room">
      <header className="community-line">
        <button className="text-button" onClick={onBack}>
          {t('会话列表')}
        </button>
        <h3>{room.title}</h3>
        <button className="icon-button" aria-label={t('发起通话')} onClick={onCall}>
          <Phone size={17} />
        </button>
        <button className="text-button" onClick={() => setSettings(!settings)}>
          {t('会话设置')}
        </button>
        <button
          className="text-button"
          onClick={() => {
            setCollect(!collect);
            setSelected([]);
          }}
        >
          {t('整理聊天材料')}
        </button>
      </header>
      {room.announcement && <p className="community-note">{room.announcement}</p>}
      {settings && (
        <div className="community-card">
          <div className="community-line">
            {(['pinned', 'muted', 'archived'] as const).map((key, i) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={room[key]}
                  onChange={(e) =>
                    void run(async () => {
                      await send('PUT', path + '/personal', {
                        action: 'options',
                        pinned: room.pinned,
                        muted: room.muted,
                        archived: room.archived,
                        [key]: e.target.checked,
                      });
                    })
                  }
                />
                {t(['置顶', '静音', '归档'][i]!)}
              </label>
            ))}
            <button className="text-button" onClick={() => setClear(!clear)}>
              {t('清空我的记录')}
            </button>
            {clear && (
              <button
                className="button button-secondary"
                onClick={() =>
                  void run(async () => {
                    await send('PUT', path + '/personal', { action: 'clear' });
                    dirty.current = false;
                    draft.current = undefined;
                    sessionStorage.removeItem(storeKey);
                    setText('');
                    setClear(false);
                  })
                }
              >
                {t('确认清空')}
              </button>
            )}
          </div>
          <div className="community-line">
            {room.members.map((m) => (
              <button className="text-button" key={m.id} onClick={() => onProfile(m.id)}>
                {m.name}
                {m.status === 'invited' ? ' · ' + t('等待回应') : ''}
              </button>
            ))}
          </div>
          {room.kind === 'group' && room.role !== 'member' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  void manage({
                    action: 'metadata',
                    title: d.get('title'),
                    description: d.get('desc'),
                    announcement: d.get('news'),
                    expectedVersion: room.version,
                  });
                }}
              >
                <label>
                  {t('群名称')}
                  <input name="title" required defaultValue={room.title} />
                </label>
                <label>
                  {t('群简介')}
                  <input name="desc" defaultValue={room.description} />
                </label>
                <label>
                  {t('群公告')}
                  <input name="news" defaultValue={room.announcement} />
                </label>
                <button className="text-button">{t('保存群资料')}</button>
              </form>
              <div className="community-line">
                <select
                  aria-label={t('邀请好友')}
                  value={invite}
                  onChange={(e) => setInvite(e.target.value)}
                >
                  <option value="">{t('邀请好友')}</option>
                  {contacts?.items
                    .filter((m) => !room.members.some((x) => x.id === m.id))
                    .map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.display_name}
                      </option>
                    ))}
                </select>
                <button
                  disabled={!invite}
                  className="text-button"
                  onClick={() => void manage({ action: 'invite', members: [invite] })}
                >
                  {t('邀请')}
                </button>
                <button
                  className="text-button"
                  onClick={() =>
                    void run(async () => {
                      setLink(await send('POST', path + '/links', {}));
                    })
                  }
                >
                  {t('生成邀请链接')}
                </button>
              </div>
              {link && (
                <div className="community-line">
                  <input
                    readOnly
                    aria-label={t('邀请链接')}
                    value={
                      location.origin + location.pathname + '#/studio?groupInvite=' + link.token
                    }
                  />
                  <button
                    onClick={() =>
                      void run(async () => {
                        await send('DELETE', path + '/links/' + link.id);
                        setLink(undefined);
                      })
                    }
                  >
                    {t('撤销链接')}
                  </button>
                </div>
              )}
              <div className="community-line">
                <select
                  aria-label={t('选择群成员')}
                  value={control}
                  onChange={(e) => setControl(e.target.value)}
                >
                  <option value="">{t('选择群成员')}</option>
                  {room.members
                    .filter((m) => m.id !== actor && m.status === 'active')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
                <button
                  disabled={!control}
                  onClick={() => void manage({ action: 'remove', target: control })}
                >
                  {t('移出群聊')}
                </button>
                {room.role === 'owner' && (
                  <>
                    <button
                      disabled={!control}
                      onClick={() =>
                        void manage({
                          action: 'role',
                          target: control,
                          role:
                            room.members.find((m) => m.id === control)?.role === 'admin'
                              ? 'member'
                              : 'admin',
                        })
                      }
                    >
                      {t('切换管理员')}
                    </button>
                    <button
                      disabled={!control}
                      onClick={() => void manage({ action: 'transfer', target: control })}
                    >
                      {t('移交群主')}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          {room.pendingOwner === actor && (
            <button onClick={() => void manage({ action: 'accept-owner' })}>
              {t('接受群主身份')}
            </button>
          )}
          {room.kind === 'group' && (
            <button
              className="text-button"
              onClick={() => {
                if (window.confirm(t('确认离开此会话？')))
                  void run(async () => {
                    await send('POST', path + '/manage', {
                      action: room.role === 'owner' ? 'close' : 'leave',
                    });
                    onBack();
                  });
              }}
            >
              {t(room.role === 'owner' ? '解散群聊' : '退出群聊')}
            </button>
          )}
        </div>
      )}
      <div className="community-history-tools">
        <input
          type="search"
          maxLength={140}
          aria-label={t('搜索消息或附件')}
          placeholder={t('搜索消息或附件')}
          value={search}
          onChange={(e) => filterBy(setSearch, e.target.value)}
        />
        <details className="history-filters">
          <summary>
            {t('筛选记录')}
            {(day || sender || media) && ' · ' + [day, sender, media].filter(Boolean).length}
          </summary>
          <div className="community-line">
            <label>
              {t('日期范围')}
              <select
                aria-label={t('日期范围')}
                value={calendar}
                onChange={(e) => {
                  setCalendar(e.target.value as 'day' | 'month');
                  filterBy(setDay, '');
                }}
              >
                <option value="day">{t('按日')}</option>
                <option value="month">{t('按月')}</option>
              </select>
            </label>
            <label>
              {t('消息日期')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
              <input
                type={calendar === 'day' ? 'date' : 'month'}
                aria-label={t('消息日期')}
                value={day}
                onChange={(e) => filterBy(setDay, e.target.value)}
              />
            </label>
            <label>
              {t('发信人')}
              <select aria-label={t('发信人')} value={sender} onChange={(e) => filterBy(setSender, e.target.value)}>
                <option value="">{t('全部成员')}</option>
                {room.members
                  .filter((m) => m.status === 'active')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t('消息类别')}
              <select aria-label={t('消息类别')} value={media} onChange={(e) => filterBy(setMedia, e.target.value)}>
                <option value="">{t('全部消息')}</option>
                {(['image', 'audio', 'file', 'reference'] as const).map((v, i) => (
                  <option key={v} value={v}>
                    {t(['图片', '音频', '文件', '项目引用'][i]!)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
        {anchor && (
          <button type="button" className="text-button" onClick={() => setAnchor('')}>
            {t(filtering ? '返回查找结果' : '返回全部消息')}
          </button>
        )}
        {thread && !anchor && <button onClick={() => setThread('')}>{t('返回全部消息')}</button>}
      </div>
      <div className="community-history" ref={historyElement} aria-label={t('聊天记录')}>
        <div className="community-line">
          {!anchor && items.length === 60 && (
            <button onClick={() => setPages([...pages, day ? items.at(-1)!.seq : items[0]!.seq])}>
              {t(day ? '加载较晚消息' : '加载更早的消息')}
            </button>
          )}
          {!anchor && pages.length > 0 && (
            <button onClick={() => setPages(pages.slice(0, -1))}>
              {t(day ? '返回较早消息' : '返回较新消息')}
            </button>
          )}
        </div>
        {history?.error && <p role="alert">{history.error}</p>}
        {history?.value && !items.length && (
          <p className="community-empty">
            <ChatCircleDots />
            {t('暂无消息')}
          </p>
        )}
        {items.map((m) => (
          <article
            key={m.id}
            ref={m.id === anchor ? located : undefined}
            tabIndex={-1}
            data-message-id={m.id}
            data-located={m.id === anchor || undefined}
            className={'community-bubble ' + (m.sender === actor ? 'own' : '')}
          >
            <small>{m.hidden ? t(m.hidden === 'blocked' ? '已折叠' : '消息已撤回') : m.name}</small>
            {!m.hidden && (
              <>
                {collect && m.body && (
                  <label className="community-check">
                    <input
                      type="checkbox"
                      checked={selected.includes(m.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, m.id]
                            : selected.filter((x) => x !== m.id),
                        )
                      }
                    />
                    {t('选择此消息')}
                  </label>
                )}
                {m.replied &&
                  (m.replyTo ? (
                    <button className="text-button" onClick={() => showContext(m.replyTo!, m.id)}>
                      {t('定位被回复消息')}
                    </button>
                  ) : (
                    <small>{t('原消息不可见')}</small>
                  ))}
                <p>{m.body}</p>
                {m.edited && <small>{t('已编辑')}</small>}
                {filtering && !anchor && (
                  <button className="text-button" onClick={() => showContext(m.id, m.id)}>
                    {t('查看前后消息')}
                  </button>
                )}
                {m.attachment &&
                  (m.attachment.mime.startsWith('audio/') ? (
                    <audio controls src={'/v1/social' + path + '/messages/' + m.id + '/file'} />
                  ) : (
                    <a download href={'/v1/social' + path + '/messages/' + m.id + '/file'}>
                      {m.attachment.name}
                    </a>
                  ))}
                {m.reference &&
                  (m.reference.available ? (
                    <button className="text-button" onClick={() => onSource(m.reference as Source)}>
                      {m.reference.title} · V{m.reference.version}
                    </button>
                  ) : (
                    <small>{t('引用已不可访问')}</small>
                  ))}
                <details className="history-message-actions">
                  <summary aria-label={t('消息操作')}>···</summary>
                  <div className="community-line">
                    <button
                      className="text-button"
                      onClick={() => {
                        setReply(m);
                        setEditing(undefined);
                      }}
                    >
                      {t('回复')}
                    </button>
                    <button
                      className="text-button"
                      onClick={() => {
                        setPages([]);
                        setAnchor('');
                        setSearch('');
                        setDay('');
                        setSender('');
                        setMedia('');
                        setThread(m.replyTo ?? m.id);
                      }}
                    >
                      {t('话题串')}
                    </button>
                    {m.sender === actor ? (
                      <>
                        <button
                          className="text-button"
                          onClick={() => {
                            setEditing(m);
                            change(m.body ?? '');
                            setReply(undefined);
                          }}
                        >
                          {t('编辑')}
                        </button>
                        <button
                          className="text-button"
                          onClick={() =>
                            void run(async () => {
                              await send('PATCH', path + '/messages/' + m.id, {
                                action: 'withdraw',
                                expectedVersion: m.version,
                              });
                            })
                          }
                        >
                          {t('撤回')}
                        </button>
                      </>
                    ) : (
                      <button className="text-button" onClick={() => onReport('message', m.id, id)}>
                        {t('举报')}
                      </button>
                    )}
                  </div>
                </details>
              </>
            )}
          </article>
        ))}
      </div>
      <Materials
        room={id}
        actor={actor}
        selected={selected}
        active={collect}
        tick={tick}
        run={run}
        onOpen={onSource}
        onDone={() => {
          setCollect(false);
          setSelected([]);
        }}
      />
      <form
        className="community-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void run(deliver);
        }}
      >
        {(reply || editing) && (
          <div className="community-line">
            <small>
              {t(editing ? '编辑' : '回复')} · {(editing ?? reply)?.body?.slice(0, 48)}
            </small>
            <button
              type="button"
              onClick={() => {
                if (editing) change('');
                setReply(undefined);
                setEditing(undefined);
              }}
            >
              {t('取消')}
            </button>
          </div>
        )}
        <textarea
          aria-label={t('消息内容')}
          placeholder={t('写消息')}
          maxLength={12000}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
        {file && (
          <small>
            {file.name} {progress > 0 ? progress + '%' : ''}{' '}
            <button type="button" onClick={() => setFile(undefined)}>
              {t('移除')}
            </button>
          </small>
        )}
        <div className="community-line">
          <label className="community-upload">
            <Paperclip size={16} />
            {t('附件')}
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.txt,.pdf,.wav,.webm,.ogg"
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button type="button" className="text-button" onClick={() => void run(record)}>
            <Microphone size={15} />
            {t(isRecording ? '结束录音' : '语音')}
          </button>
          {sources.length > 0 && (
            <select
              aria-label={t('引用作品')}
              value={refId}
              onChange={(e) => setRefId(e.target.value)}
            >
              <option value="">{t('引用作品')}</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} · V{s.version}
                </option>
              ))}
            </select>
          )}
          {room.kind !== 'dm' && (
            <select
              value={mention}
              aria-label={t('提及成员')}
              onChange={(e) => setMention(e.target.value)}
            >
              <option value="">{t('提及成员')}</option>
              {room.role !== 'member' && <option value="everyone">@{t('所有人')}</option>}
              {room.members
                .filter((m) => m.status === 'active' && m.id !== actor)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    @{m.name}
                  </option>
                ))}
            </select>
          )}
          <button type="button" className="text-button" onClick={() => void run(saveDraft)}>
            {t('保存草稿')}
          </button>
          <button className="button button-primary" disabled={!text.trim() && !file && !refId}>
            <PaperPlaneTilt size={15} />
            {t('发送')}
          </button>
        </div>
        {notice && <small role="status">{notice}</small>}
      </form>
    </section>
  );
}
