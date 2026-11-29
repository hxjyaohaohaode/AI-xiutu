import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, jsonRequest } from '../lib/api';

export type Member = {
  id: string;
  display_name: string;
  nickname?: string;
  friends?: boolean;
  tags?: string[];
  starred?: boolean;
  chat_only?: boolean;
  hide_mine?: boolean;
  hide_theirs?: boolean;
};
export type Room = {
  id: string;
  kind: 'dm' | 'group' | 'project';
  title: string;
  role: string;
  status: string;
  pinned: boolean;
  muted: boolean;
  archived: boolean;
  unread: number;
};
export type RoomDetail = Room & {
  members: { id: string; name: string; role: string; status: string }[];
  description: string;
  announcement: string;
  version: number;
  seq: number;
  readSeq: number;
  draft: string;
  draftVersion: number;
  pendingOwner: string | null;
};
export type Source = {
  kind: 'document' | 'artwork';
  id: string;
  version: number;
  title?: string;
  anchor?: string;
  projectId?: string;
};
export type Message = {
  id: string;
  seq: number;
  sender?: string;
  name?: string;
  body?: string;
  hidden?: string;
  createdAt?: string;
  version?: number;
  edited?: boolean;
  replyTo?: string;
  replied?: boolean;
  mentioned?: boolean;
  attachment?: { name: string; mime: string };
  reference?: Partial<Source> & { available: boolean };
};
export type Invite = {
  id: string;
  kind: string;
  note: string;
  origin: string;
  state: string;
  outgoing: boolean;
  peer: string;
  display_name: string;
};
export type ContactBook = { items: Member[]; requests: Invite[]; blocks: Member[] };
export type Post = {
  id: string;
  kind: string;
  title: string;
  body: string;
  tags: string[];
  author: string;
  display_name: string;
  media: string[];
  likes: number;
  liked: boolean;
  bookmarked: boolean;
  subscribed: boolean;
  version: number;
  comments: string;
  state: string;
  audience: string;
  circle_id: string | null;
  included?: string[];
  excluded?: string[];
  featured: boolean;
  pinned: boolean;
  feature_reason: string;
  published_at: string;
  source?: Partial<Source> & { available: boolean };
  replies?: {
    id: string;
    parent: string | null;
    author: string;
    display_name: string;
    body: string;
    hidden: boolean;
  }[];
};
export type Circle = {
  id: string;
  name: string;
  description: string;
  rules: string;
  join_policy: string;
  discoverable: boolean;
  members: number;
  state: string | null;
  role: string | null;
  version: number;
};
export type Crew = {
  id: string;
  title: string;
  summary: string;
  skills: string[];
  owner: string;
  state: string;
  joined: boolean;
  version: number;
  roomId: string | null;
  pendingOwner: string | null;
  deadline: string | null;
  roles: {
    id: string;
    title: string;
    terms: string;
    seats: number;
    filled: number;
    version: number;
    closed: boolean;
  }[];
  applications: {
    id: string;
    actor: string;
    display_name: string;
    statement: string;
    role_id: string;
    state: string;
    work_id: string | null;
  }[];
  members: { user_id: string; display_name: string; credit: string; credit_approved: boolean }[];
  outcomes: { id: string; title: string; approved: boolean }[];
};
export type Profile = {
  user_id: string;
  code: string;
  bio: string;
  skills: string;
  cooperation: string;
  discoverable: boolean;
  requests_open: boolean;
  team_direct: boolean;
  bio_scope: string;
  work_scope: string;
  circles_scope: string;
  moment_days: number;
  version: number;
  avatar_id: string | null;
};
export type Action = (fn: () => Promise<void>) => Promise<boolean>;
export const send = <T = Record<string, unknown>>(method: string, path: string, body?: unknown) =>
  api<T>('/social' + path, jsonRequest(method, body));
export function useRemote<T>(path: string | null, tick = 0, interval = 0) {
  const [snapshot, set] = useState<{ path: string; value?: T; error?: string }>(),
    generation = useRef(0);
  useEffect(() => {
    const seq = ++generation.current;
    if (!path) return;
    const c = new AbortController();
    let active = false;
    async function read() {
      if (active || c.signal.aborted || !path) return;
      active = true;
      try {
        const v = await api<T>(path, { signal: c.signal, cache: 'no-store' });
        if (seq === generation.current && !c.signal.aborted) set({ path, value: v });
      } catch (e) {
        if (!c.signal.aborted && seq === generation.current) set({ path, error: errorMessage(e) });
      } finally {
        active = false;
      }
    }
    void read();
    const visible = () => {
      if (!document.hidden) void read();
    };
    const timer = interval ? window.setInterval(visible, interval) : undefined;
    document.addEventListener('visibilitychange', visible);
    return () => {
      c.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [path, tick, interval]);
  return snapshot?.path === path ? snapshot : undefined;
}
export function useAction() {
  const [tick, refresh] = useState(0),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    processing = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback<Action>(async (fn) => {
    if (processing.current) return false;
    processing.current = true;
    setError('');
    setBusy(true);
    try {
      await fn();
      if (mounted.current) refresh((n) => n + 1);
      return true;
    } catch (e) {
      if (mounted.current) setError(errorMessage(e));
      return false;
    } finally {
      processing.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);
  return { run, busy, error, tick, refresh: () => refresh((i) => i + 1) };
}
export async function upload(file: File, onProgress?: (percent: number) => void) {
  if (file.size > 12 * 1024 * 1024 || !file.size) throw Error('请选择 12 MB 以内的非空文件');
  const { id } = await send<{ id: string }>('POST', '/uploads', {
    name: file.name,
    size: file.size,
  });
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + 192 * 1024),
      bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
    const chunk = { offset, data: btoa(binary) };
    let res: { received: number; ready: boolean };
    try {
      res = await send('PUT', '/uploads/' + id, chunk);
    } catch (e) {
      const saved = await send<{ received: number; ready: boolean }>('GET', '/uploads/' + id);
      if (saved.received <= offset) throw e;
      res = saved;
    }
    if (res.received <= offset) throw Error('附件续传失败');
    offset = res.received;
    onProgress?.(Math.round((100 * offset) / file.size));
  }
  return id;
}
