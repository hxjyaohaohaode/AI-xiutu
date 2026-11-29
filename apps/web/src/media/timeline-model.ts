export type Clip = {
  id: string;
  assetId: string;
  name: string;
  duration: number;
  inPoint: number;
  outPoint: number;
  rate: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  caption: string;
  volumeKeys?: { time: number; gain: number }[];
  fadeCurve?: 'linear' | 'equalPower' | 'smooth';
};
export type Timeline = {
  id: string;
  owner: string;
  title: string;
  version: number;
  format: 'wide' | 'portrait' | 'square';
  clips: Clip[];
};
export type TimelineAsset = { owner: string; id: string; blob: Blob };
export const timelineFps = 30;
export const fileLimit = 96 * 1024 * 1024;
export const timelineLimits = { clips: 48, seconds: 600, assetBytes: 256 * 1024 * 1024 };
export const clipLength = (clip: Clip) => (clip.outPoint - clip.inPoint) / clip.rate;
export function duration(timeline: Timeline) {
  return timeline.clips.reduce((total, c) => total + clipLength(c), 0);
}
export function gainAt(clip: Clip, sourceTime: number) {
  const elapsed = Math.max(0, (sourceTime - clip.inPoint) / clip.rate),
    left = Math.max(0, (clip.outPoint - sourceTime) / clip.rate);
  const fade = Math.min(
    1,
    clip.fadeIn ? elapsed / clip.fadeIn : 1,
    clip.fadeOut ? left / clip.fadeOut : 1,
  );
  const curve =
    clip.fadeCurve === 'equalPower'
      ? Math.sin((fade * Math.PI) / 2)
      : clip.fadeCurve === 'smooth'
        ? fade * fade * (3 - 2 * fade)
        : fade;
  return clip.volume * curve * automationAt(clip, sourceTime);
}
export function automationAt(clip: Clip, time: number) {
  const keys = clip.volumeKeys;
  if (!keys?.length) return 1;
  let lo = 0,
    hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid]!.time < time) lo = mid + 1;
    else hi = mid;
  }
  const right = keys[lo],
    left = keys[lo - 1];
  if (!right) return left!.gain;
  if (right.time === time || right.time === 0) return right.gain;
  const start = left?.time ?? 0,
    gain = left?.gain ?? 1;
  return (
    gain + (right.gain - gain) * Math.min(1, Math.max(0, (time - start) / (right.time - start)))
  );
}
export type TrimAction = 'ripple-in' | 'ripple-out' | 'roll' | 'slip' | 'slide';
/** Frame offsets use delivery time. Convert each affected edge into its own source clock. */
export function trimTimeline(
  t: Timeline,
  index: number,
  action: TrimAction,
  frames: number,
): Timeline | null {
  if (!Number.isSafeInteger(frames) || !frames || !t.clips[index]) return null;
  const delta = frames / timelineFps,
    clips = t.clips.slice();
  function move(i: number, head: boolean, tail: boolean) {
    const c = clips[i];
    if (!c) return false;
    const d = delta * c.rate,
      next = { ...c, inPoint: c.inPoint + (head ? d : 0), outPoint: c.outPoint + (tail ? d : 0) };
    if (!validClip(next) || next.outPoint > c.duration + 1e-7) return false;
    clips[i] = next;
    return true;
  }
  let ok = false;
  switch (action) {
    case 'ripple-in':
      ok = move(index, true, false);
      break;
    case 'ripple-out':
      ok = move(index, false, true);
      break;
    case 'roll':
      ok = move(index, false, true) && move(index + 1, true, false);
      break;
    case 'slip':
      ok = move(index, true, true);
      break;
    case 'slide':
      ok = move(index - 1, false, true) && move(index + 1, true, false);
      break;
  }
  const next = { ...t, clips };
  return ok && duration(next) <= timelineLimits.seconds ? next : null;
}
export function validClip(c: Clip) {
  return (
    [c.duration, c.inPoint, c.outPoint, c.rate, c.volume, c.fadeIn, c.fadeOut].every(
      Number.isFinite,
    ) &&
    c.inPoint >= 0 &&
    c.outPoint <= c.duration + 0.002 &&
    c.outPoint - c.inPoint >= 0.05 &&
    c.rate >= 0.25 &&
    c.rate <= 4 &&
    c.volume >= 0 &&
    c.volume <= 1 &&
    c.fadeIn >= 0 &&
    c.fadeOut >= 0 &&
    c.fadeIn <= 30 &&
    c.fadeOut <= 30 &&
    (c.fadeCurve === undefined || ['linear', 'equalPower', 'smooth'].includes(c.fadeCurve)) &&
    (c.volumeKeys === undefined ||
      (Array.isArray(c.volumeKeys) &&
        c.volumeKeys.length <= 96 &&
        c.volumeKeys.every(
          (k, i) =>
            k &&
            Number.isFinite(k.time) &&
            Number.isFinite(k.gain) &&
            k.time >= 0 &&
            k.time <= c.duration &&
            k.gain >= 0 &&
            k.gain <= 1 &&
            (!i || k.time > c.volumeKeys![i - 1]!.time),
        ))) &&
    c.caption.length <= 300
  );
}
export function splitClip(c: Clip, time: number): Clip[] | null {
  if (!Number.isFinite(time) || time - c.inPoint < 0.05 || c.outPoint - time < 0.05) return null;
  return [
    { ...c, outPoint: time, fadeOut: 0 },
    { ...c, id: crypto.randomUUID(), inPoint: time, fadeIn: 0 },
  ];
}
function timecode(sec: number, srt: boolean) {
  const ms = Math.round(sec * 1000),
    pad = (v: number, n = 2) => String(v).padStart(n, '0');
  return (
    pad(Math.floor(ms / 3600000)) +
    ':' +
    pad(Math.floor(ms / 60000) % 60) +
    ':' +
    pad(Math.floor(ms / 1000) % 60) +
    (srt ? ',' : '.') +
    pad(ms % 1000, 3)
  );
}
export function subtitles(timeline: Timeline, srt: boolean) {
  let time = 0,
    index = 0;
  const groups = timeline.clips.flatMap((c) => {
    const start = time;
    time += clipLength(c);
    if (!c.caption.trim()) return [];
    const text = c.caption
      .trim()
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    return [
      (srt ? String(++index) + '\n' : '') +
        timecode(start, srt) +
        ' --> ' +
        timecode(time, srt) +
        '\n' +
        text,
    ];
  });
  return (srt ? '' : 'WEBVTT\n\n') + groups.join('\n\n') + '\n';
}
export function timelineSize(layout: Timeline['format']) {
  return layout === 'wide'
    ? ([1280, 720] as const)
    : layout === 'portrait'
      ? ([720, 1280] as const)
      : ([960, 960] as const);
}

let dbPromise: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (!dbPromise)
    dbPromise = new Promise<IDBDatabase>((yes, no) => {
      const req = indexedDB.open('xiutu-media-timelines', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('works', { keyPath: ['owner', 'id'] }).createIndex('owner', 'owner');
        db.createObjectStore('assets', { keyPath: ['owner', 'id'] });
        db.createObjectStore('versions', { keyPath: ['owner', 'id', 'version'] });
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          dbPromise = undefined;
        };
        yes(req.result);
      };
      req.onerror = () => {
        dbPromise = undefined;
        no(req.error);
      };
    });
  return dbPromise;
}
export async function listTimelines(owner: string): Promise<Timeline[]> {
  const db = await openDatabase();
  return new Promise((yes, no) => {
    const r = db.transaction('works').objectStore('works').index('owner').getAll(owner);
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
}
export async function readTimelineAssets(timeline: Timeline): Promise<Map<string, Blob>> {
  const db = await openDatabase(),
    tx = db.transaction('assets'),
    assets = tx.objectStore('assets');
  const entries = await Promise.all(
    [...new Set(timeline.clips.map((c) => c.assetId))].map(
      (id) =>
        new Promise<[string, Blob]>((yes, no) => {
          const r = assets.get([timeline.owner, id]);
          r.onsuccess = () => {
            if (r.result?.blob) yes([id, r.result.blob]);
            else no(new Error('时间线的原素材不可读取。'));
          };
          r.onerror = () => no(r.error);
        }),
    ),
  );
  return new Map(entries);
}
export async function saveTimeline(timeline: Timeline, additions: TimelineAsset[] = []) {
  if (
    !timeline.title.trim() ||
    timeline.title.length > 120 ||
    timeline.clips.length > timelineLimits.clips ||
    duration(timeline) > timelineLimits.seconds ||
    !timeline.clips.every(validClip)
  )
    throw new Error('片段参数或时间线长度超出范围。');
  const db = await openDatabase(),
    next = { ...timeline, title: timeline.title.trim(), version: timeline.version + 1 };
  return new Promise<Timeline>((yes, no) => {
    const tx = db.transaction(['works', 'assets', 'versions'], 'readwrite'),
      works = tx.objectStore('works'),
      assets = tx.objectStore('assets');
    const read = works.get([timeline.owner, timeline.id]);
    let failure: Error | undefined;
    read.onsuccess = () => {
      if ((read.result?.version ?? 0) !== timeline.version) {
        failure = new Error('其他窗口已保存新版本，请重新打开时间线。');
        tx.abort();
        return;
      }
      for (const a of additions) {
        if (a.owner !== timeline.owner || !a.blob.size || a.blob.size > fileLimit) {
          failure = new Error('时间线素材超过范围。');
          tx.abort();
          return;
        }
        assets.add(a);
      }
      works.put(next);
      tx.objectStore('versions').add(next);
    };
    tx.oncomplete = () => yes(next);
    tx.onabort = () => no(failure ?? tx.error ?? new Error('本机存储空间不足。'));
  });
}
export async function readTimelineVersion(
  t: Timeline,
  version: number,
): Promise<Timeline | undefined> {
  const db = await openDatabase();
  return new Promise((yes, no) => {
    const r = db.transaction('versions').objectStore('versions').get([t.owner, t.id, version]);
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
}
