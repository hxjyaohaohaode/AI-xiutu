import { useCallback, useEffect, useRef, useState } from 'react';
import { ClockCounterClockwise, Phone, UsersThree } from '@phosphor-icons/react';
import { TEAM_VOICE_MAX_MEMBERS } from '@ai-xiutu/contracts';
import { Modal } from '../components/Ui';
import { ChoiceSelect } from '../components/ChoiceSelect';
import { api, errorMessage, jsonRequest } from '../lib/api';
import { secureUuid } from '../lib/uuid';
import type { Project, Space } from '../lib/types';
import { t } from '../i18n';
import { TeamVoiceControls } from './TeamVoiceControls';
import type { TeamVoiceState } from './useTeamVoice';
import './call-center.css';

type MemberState = 'accepted' | 'pending' | 'declined';
type Participant = { userId: string; displayName: string; state: MemberState };
type DirectCall = {
  id: string;
  spaceId: string;
  spaceName: string;
  linkedProjectId: string | null;
  linkedProjectTitle: string | null;
  hostId: string;
  hostName: string;
  myState: MemberState;
  status: 'open' | 'ended' | 'expired';
  members: Participant[];
};
const stateLabels: Record<MemberState, string> = {
  accepted: '已接受',
  pending: '等待回应',
  declined: '已谢绝',
};
export function useCallInbox(actor?: string) {
  const [snapshot, setSnapshot] = useState<{ actor?: string; calls: DirectCall[]; error: string }>({
    calls: [],
    error: '',
  });
  const current = useRef(actor);
  current.current = actor;
  const serial = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++serial.current;
    if (!actor) return;
    try {
      const { calls } = await api<{ calls: DirectCall[] }>('/me/team-calls', { cache: 'no-store' });
      if (seq === serial.current && current.current === actor)
        setSnapshot({ actor, calls, error: '' });
    } catch (e) {
      if (seq === serial.current && current.current === actor)
        setSnapshot((old) => ({
          actor,
          calls: old.actor === actor ? old.calls : [],
          error: errorMessage(e),
        }));
    }
  }, [actor]);
  useEffect(() => {
    if (!actor) return;
    const refreshVisible = () => {
      if (!document.hidden) void refresh();
    };
    refreshVisible();
    const timer = window.setInterval(refreshVisible, 8000);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('focus', refreshVisible);
    return () => {
      ++serial.current;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('focus', refreshVisible);
    };
  }, [actor, refresh]);
  return {
    calls: snapshot.actor === actor ? snapshot.calls : [],
    error: snapshot.actor === actor ? snapshot.error : '',
    refresh,
  };
}

function MemberPicker({
  spaceId,
  actor,
  excluded,
  limit,
  value,
  onChange,
}: {
  spaceId: string;
  actor: string;
  excluded: string[];
  limit: number;
  value: string[];
  onChange: (members: string[]) => void;
}) {
  const [list, setList] = useState<{ id: string; members: Participant[]; error: string }>();
  useEffect(() => {
    const c = new AbortController();
    void api<{ members: Participant[] }>('/spaces/' + spaceId + '/members', { signal: c.signal })
      .then((v) => {
        if (!c.signal.aborted) setList({ id: spaceId, members: v.members, error: '' });
      })
      .catch((e) => {
        if (!c.signal.aborted) setList({ id: spaceId, members: [], error: errorMessage(e) });
      });
    return () => c.abort();
  }, [spaceId, actor]);
  const items =
    list?.id === spaceId
      ? list.members.filter((m) => m.userId !== actor && !excluded.includes(m.userId))
      : [];
  return (
    <fieldset className="call-member-picker">
      <legend>{t('选择通话成员')} · {value.length}/{Math.max(0,limit)}</legend>
      {items.map((m) => (
        <label key={m.userId}>
          <input
            type="checkbox"
            checked={value.includes(m.userId)}
            disabled={!value.includes(m.userId) && value.length >= limit}
            onChange={(e) =>
              onChange(
                e.target.checked ? [...value, m.userId] : value.filter((id) => id !== m.userId),
              )
            }
          />
          {m.displayName}
        </label>
      ))}
      {list?.id === spaceId && !items.length && (
        <small>{list.error || t('暂无可邀请的成员')}</small>
      )}
    </fieldset>
  );
}

export function CallCenter({
  initialRoster,
  actor,
  spaces,
  inbox,
  room,
  selected,
  onSelect,
  individualBusy,
  onIndividual,
  onProject,
  onAuth,
  onClose,
}: {
  actor?: string;
  initialRoster?:{spaceId:string;members:string[]};
  spaces: Space[];
  inbox: ReturnType<typeof useCallInbox>;
  room: TeamVoiceState;
  selected?: string;
  onSelect: (id?: string) => void;
  individualBusy: boolean;
  onIndividual: () => void;
  onProject: (id: string, notes: boolean) => void;
  onAuth: () => void;
  onClose: () => void;
}) {
  const teams = spaces.filter((s) => s.kind === 'team');
  const [space, setSpace] = useState(initialRoster?.spaceId ?? teams[0]?.id ?? '');
  const [members, setMembers] = useState<string[]>(initialRoster?.members ?? []),
    [additional, setAdditional] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(''),
    [history, setHistory] = useState<DirectCall[] | null>(null);
  const [ending, setEnding] = useState(false);
  const active = inbox.calls.find((c) => c.id === selected);
  const availableSpace = teams.find((v) => v.id === space)?.id ?? teams[0]?.id;
  const alive = useRef(true),
    working = useRef(false),
    request = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setAdditional([]);
    setEnding(false);
  }, [selected]);
  const [teamProjects, setTeamProjects] = useState<{ space: string; projects: Project[] }>();
  const [linkedProject, setLinkedProject] = useState('');
  useEffect(() => {
    if (!actor || !availableSpace) return;
    const controller = new AbortController();
    void api<{ projects: Project[] }>('/projects?spaceId=' + availableSpace, {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted)
          setTeamProjects({ space: availableSpace, projects: value.projects });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMsg(errorMessage(error));
      });
    return () => controller.abort();
  }, [actor, availableSpace]);
  const projectOptions =
    teamProjects?.space === availableSpace ? (teamProjects?.projects ?? []) : [];
  const chosenProject = projectOptions.find((p) => p.id === linkedProject);
  const canSwitch = room.state === 'idle' && !individualBusy;
  async function run(fn: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMsg('');
    try {
      await fn();
      await inbox.refresh();
    } catch (e) {
      if (alive.current) setMsg(errorMessage(e));
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function create() {
    if (!availableSpace || !members.length || !canSwitch) return;
    const signature = JSON.stringify([availableSpace, [...members].sort(), chosenProject?.id]);
    if (request.current?.signature !== signature)
      request.current = { signature, key: secureUuid() };
    const { id } = await api<{ id: string }>(
      '/spaces/' + availableSpace + '/calls',
      jsonRequest('POST', {
        memberIds: members,
        idempotencyKey: request.current.key,
        linkedProjectId: chosenProject?.id,
      }),
    );
    if (alive.current) {
      request.current = null;
      setMembers([]);
      setHistory(null);
      onSelect(id);
    }
  }
  async function respond(call: DirectCall, state: MemberState) {
    await api('/team-calls/' + call.id + '/respond', jsonRequest('POST', { state }));
    if (alive.current && state === 'accepted') onSelect(call.id);
  }
  function name(call: DirectCall) {
    return (
      call.members
        .filter((m) => m.userId !== actor)
        .map((m) => m.displayName)
        .join('、') || call.hostName
    );
  }
  const otherCalls = inbox.calls.filter((c) => c.id !== active?.id);
  useEffect(() => {
    if (room.roomKind === 'call' && room.state === 'connected') void inbox.refresh();
  }, [room.roomKind, room.state, room.roster.members.length, selected, inbox.refresh]);
  const visibleHistory = history?.filter((c) => c.status !== 'open' || c.myState === 'declined');
  return (
    <Modal title={t('通话')} className="studio-dialog call-center" onClose={onClose}>
      <div className="call-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={onIndividual}
          disabled={room.state !== 'idle'}
        >
          <Phone size={17} />
          {t('与 AI 通话')}
        </button>
        {actor && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            aria-pressed={history !== null}
            onClick={() => {
              if (history) setHistory(null);
              else
                void run(async () => {
                  const r = await api<{ calls: DirectCall[] }>('/me/team-calls?history=true', {
                    cache: 'no-store',
                  });
                  if (alive.current) setHistory(r.calls);
                });
            }}
          >
            <ClockCounterClockwise size={17} />
            {t('通话记录')}
          </button>
        )}
      </div>
      {!actor ? (
        <button type="button" className="button button-primary" onClick={onAuth}>
          {t('登录后联系团队成员')}
        </button>
      ) : (
        <>
          {!!visibleHistory && (
            <div aria-label={t('通话记录')}>
              {visibleHistory.length ? (
                visibleHistory.map((c) => (
                  <p key={c.id}>
                    {name(c)} · {c.spaceName} ·{' '}
                    {t(
                      c.myState === 'declined'
                        ? '已谢绝'
                        : c.status === 'expired'
                          ? '已过期'
                          : '已结束',
                    )}
                  </p>
                ))
              ) : (
                <p>{t('暂无已结束的通话')}</p>
              )}
            </div>
          )}
          {otherCalls.length > 0 && (
            <div className="call-list" aria-label={t('团队通话')}>
              {otherCalls.map((c) => (
                <div key={c.id} className="call-row">
                  <div>
                    <strong>{name(c)}</strong>
                    <small>
                      {c.spaceName} · {c.hostName}
                      {t('发起的通话')}
                    </small>
                  </div>
                  {c.myState === 'pending' ? (
                    <span className="call-actions">
                      <button
                        disabled={busy || !canSwitch}
                        className="button button-primary"
                        onClick={() => void run(() => respond(c, 'accepted'))}
                      >
                        {t('接受邀请')}
                      </button>
                      <button
                        disabled={busy}
                        className="text-button"
                        onClick={() => void run(() => respond(c, 'declined'))}
                      >
                        {t('谢绝')}
                      </button>
                    </span>
                  ) : (
                    <button
                      className="text-button"
                      disabled={busy || (!canSwitch && selected !== c.id)}
                      aria-pressed={selected === c.id}
                      onClick={() => onSelect(c.id)}
                    >
                      {t(selected === c.id ? '当前通话' : '打开通话')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {selected && !active && room.state === 'idle' && (
            <button className="text-button" onClick={() => onSelect()}>
              {t('收起通话详情')}
            </button>
          )}
          {active && (
            <section className="call-detail">
              <strong>{name(active)}</strong>
              <details key={room.state} open={room.state !== 'connected'}>
                <summary>{t('邀请与回应')}</summary>
                <ul>
                  {active.members.map((m) => (
                    <li key={m.userId}>
                      <span>{m.displayName}</span>
                      <small>{t(stateLabels[m.state])}</small>
                      {active.hostId === actor && m.userId !== actor && (
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          aria-label={t('移出通话') + ' ' + m.displayName}
                          onClick={() =>
                            void run(async () => {
                              await api('/team-calls/' + active.id + '/members/' + m.userId, {
                                method: 'DELETE',
                              });
                            })
                          }
                        >
                          {t('移出通话')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
              {active.linkedProjectId && (
                <div className="call-actions">
                  <button
                    className="button button-secondary"
                    onClick={() => onProject(active.linkedProjectId!, false)}
                  >
                    {t('打开关联项目')} · {active.linkedProjectTitle}
                  </button>
                  {spaces.some(
                    (s) => s.id === active.spaceId && ['owner', 'admin', 'editor'].includes(s.role),
                  ) && (
                    <button
                      className="text-button"
                      onClick={() => onProject(active.linkedProjectId!, true)}
                    >
                      {t('在项目中写会议笔记')}
                    </button>
                  )}
                </div>
              )}
              {!individualBusy && room.roomKind === 'call' && room.artworkId === active.id && (
                <TeamVoiceControls room={room} />
              )}
              {active.hostId === actor && (
                <>
                  <details>
                    <summary>{t('追加邀请')}</summary>
                    <MemberPicker
                      spaceId={active.spaceId}
                      actor={actor}
                      excluded={active.members.map((m) => m.userId)}
                      limit={
                        TEAM_VOICE_MAX_MEMBERS -
                        active.members.filter((m) => m.state !== 'declined').length
                      }
                      value={additional}
                      onChange={setAdditional}
                    />
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={busy || !additional.length}
                      onClick={() =>
                        void run(async () => {
                          await api(
                            '/team-calls/' + active.id + '/members',
                            jsonRequest('POST', { memberIds: additional }),
                          );
                          if (alive.current) setAdditional([]);
                        })
                      }
                    >
                      {t('发送邀请')}
                    </button>
                  </details>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      if (!ending) {
                        setEnding(true);
                        return;
                      }
                      void run(async () => {
                        await api('/team-calls/' + active.id, { method: 'DELETE' });
                        if (alive.current) {
                          room.leave();
                          onSelect();
                        }
                      });
                    }}
                  >
                    {t(ending ? '确认结束所有人的通话' : '结束所有人的通话')}
                  </button>
                  {ending && (
                    <button className="text-button" onClick={() => setEnding(false)}>
                      {t('取消')}
                    </button>
                  )}
                </>
              )}
              {room.state === 'idle' && (
                <button className="text-button" onClick={() => onSelect()}>
                  {t('收起通话详情')}
                </button>
              )}
            </section>
          )}
          {canSwitch &&
            (teams.length > 0 && availableSpace ? (
              <section className="call-compose">
                <h3>
                  <UsersThree size={18} />
                  {t('发起团队通话')}
                </h3>
                <ChoiceSelect
                  label={t('团队空间')}
                  value={availableSpace}
                  options={teams.map((v) => ({ value: v.id, label: v.name }))}
                  onValueChange={(id) => {
                    setSpace(id);
                    setMembers([]);
                    setLinkedProject('');
                  }}
                />
                {projectOptions.length > 0 && (
                  <ChoiceSelect
                    label={t('通话关联项目')}
                    value={chosenProject?.id ?? 'none'}
                    options={[
                      { value: 'none', label: t('仅与成员通话') },
                      ...projectOptions.map((p) => ({ value: p.id, label: p.title })),
                    ]}
                    onValueChange={(id) => setLinkedProject(id === 'none' ? '' : id)}
                  />
                )}
                <MemberPicker
                  key={availableSpace}
                  spaceId={availableSpace}
                  actor={actor}
                  excluded={[]}
                  limit={TEAM_VOICE_MAX_MEMBERS - 1}
                  value={members}
                  onChange={setMembers}
                />
                <button
                  className="button button-primary"
                  disabled={busy || !members.length || !canSwitch}
                  onClick={() => void run(create)}
                >
                  {t('发起通话')}
                </button>
              </section>
            ) : (
              <p>{t('加入或创建团队空间后即可邀请成员。')}</p>
            ))}
        </>
      )}
      {(msg || inbox.error) && <p role="alert">{msg || inbox.error}</p>}
    </Modal>
  );
}
