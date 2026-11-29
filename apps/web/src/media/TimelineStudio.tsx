import { useEffect, useRef, useState } from 'react';
import { Modal, InlineError } from '../components/Ui';
import { TimelinePrecision } from './TimelinePrecision';
import { ChoiceSelect } from '../components/ChoiceSelect';
import { api, downloadBlob, errorMessage } from '../lib/api';
import { t } from '../i18n';
import {
  clipLength,
  duration,
  fileLimit,
  gainAt,
  listTimelines,
  readTimelineAssets,
  readTimelineVersion,
  saveTimeline,
  splitClip,
  subtitles,
  timelineLimits,
  timelineSize,
  validClip,
  type Clip,
  type Timeline,
  type TimelineAsset,
} from './timeline-model';
import {
  frameImage,
  paintClip,
  probeMedia,
  recordingType,
  timelineVideo,
  timelineWav,
} from './timeline-render';
import './timeline.css';

const fresh = (owner: string): Timeline => ({
  id: crypto.randomUUID(),
  owner,
  title: t('未命名时间线'),
  version: 0,
  format: 'wide',
  clips: [],
});
type Output = 'video' | 'wav' | 'srt' | 'vtt' | 'frame' | 'editor' | 'audio';
export function TimelineStudio({
  owner,
  projectId,
  onClose,
  onEdit,
}: {
  owner: string;
  projectId?: string;
  onClose: () => void;
  onEdit: (file: File) => Promise<boolean>;
}) {
  const [timeline, setTimeline] = useState<Timeline>(() => fresh(owner)),
    [works, setWorks] = useState<Timeline[]>([]);
  const [assets, setAssets] = useState(new Map<string, Blob>()),
    [selected, setSelected] = useState(''),
    [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false),
    [position, setPosition] = useState(0),
    [timeEntry, setTimeEntry] = useState<string | null>(null),
    [url, setUrl] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  const video = useRef<HTMLVideoElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    run = useRef<AbortController | null>(null);
  const additions = useRef<TimelineAsset[]>([]),
    chain = useRef(false),
    alive = useRef(true);
  const clip = timeline.clips.find((c) => c.id === selected) ?? timeline.clips[0];
  const blob = clip && assets.get(clip.assetId),
    index = timeline.clips.findIndex((c) => c.id === clip?.id);
  const [width, height] = timelineSize(timeline.format);
  useEffect(() => {
    alive.current = true;
    void listTimelines(owner)
      .then((rows) => {
        if (alive.current) setWorks(rows);
      })
      .catch((e) => {
        if (alive.current) setError(errorMessage(e));
      });
    return () => {
      alive.current = false;
      run.current?.abort();
    };
  }, [owner]);
  useEffect(() => {
    setPosition(clip?.inPoint ?? 0);
    if (!blob) {
      setUrl('');
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob, clip?.id]);
  useEffect(() => {
    if (!video.current || !clip) return;
    const v = video.current;
    v.playbackRate = clip.rate;
    v.preservesPitch = false;
    v.volume = gainAt(clip, v.currentTime);
    if (v.currentTime < clip.inPoint || v.currentTime > clip.outPoint) {
      v.currentTime = clip.inPoint;
      setPosition(clip.inPoint);
    }
    if (canvas.current) paintClip(canvas.current, v, clip);
  }, [clip, width, height, url]);
  useEffect(() => {
    if (!playing || !clip) return;
    let frame = 0;
    const tick = () => {
      const v = video.current;
      if (!v) return;
      if (v.readyState >= 2 && canvas.current) paintClip(canvas.current, v, clip);
      v.volume = gainAt(clip, v.currentTime);
      setPosition(v.currentTime);
      if (v.ended || v.currentTime >= clip.outPoint) {
        v.pause();
        setPlaying(false);
        if (chain.current && timeline.clips[index + 1]) setSelected(timeline.clips[index + 1]!.id);
        else chain.current = false;
      } else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, clip, timeline.clips, index]);
  function pause() {
    chain.current = false;
    video.current?.pause();
    setPlaying(false);
  }
  function change(next: Timeline) {
    pause();
    setTimeline(next);
    setDirty(true);
    setNotice('');
    setError('');
  }
  function edit(patch: Partial<Clip>) {
    if (!clip) return;
    const next = { ...clip, ...patch };
    if (!validClip(next)) {
      setError(t('片段参数或时间线长度超出范围。'));
      return;
    }
    change({ ...timeline, clips: timeline.clips.map((c) => (c.id === next.id ? next : c)) });
  }
  async function task(action: (signal: AbortSignal) => Promise<void>) {
    if (run.current) return;
    const ctrl = new AbortController();
    run.current = ctrl;
    setBusy(true);
    setError('');
    setNotice('');
    setProgress(0);
    pause();
    try {
      await action(ctrl.signal);
    } catch (e) {
      if (alive.current && !ctrl.signal.aborted) setError(errorMessage(e));
    } finally {
      if (run.current === ctrl) run.current = null;
      if (alive.current) setBusy(false);
    }
  }
  async function persist(copy = false) {
    const result = await saveTimeline(
      copy ? { ...timeline, id: crypto.randomUUID(), version: 0 } : timeline,
      additions.current,
    );
    if (!alive.current) return;
    additions.current = [];
    setTimeline(result);
    setDirty(false);
    setWorks((rows) => [result, ...rows.filter((r) => r.id !== result.id)]);
    setHistoryVersion(result.version);
    setNotice(t('时间线已保存到本机。'));
  }
  async function open(id: string) {
    await task(async (signal) => {
      if (dirty) await persist();
      const all = await listTimelines(owner),
        chosen = all.find((w) => w.id === id) ?? fresh(owner),
        media = await readTimelineAssets(chosen);
      signal.throwIfAborted();
      setWorks(all);
      setTimeline(chosen);
      setAssets(media);
      setSelected(chosen.clips[0]?.id ?? '');
      setDirty(false);
      setHistoryVersion(chosen.version);
      additions.current = [];
    });
  }
  async function addFiles(files: File[]) {
    await task(async (signal) => {
      if (
        files.length + timeline.clips.length > timelineLimits.clips ||
        files.some((f) => !f.size || f.size > fileLimit) ||
        [...assets.values(), ...files].reduce((n, b) => n + b.size, 0) > timelineLimits.assetBytes
      )
        throw new Error(t('素材超过时间线容量。'));
      const clips: Clip[] = [],
        batch: TimelineAsset[] = [];
      for (const file of files) {
        const seconds = await probeMedia(file, signal),
          assetId = crypto.randomUUID();
        const c = {
          id: crypto.randomUUID(),
          assetId,
          name: file.name.slice(0, 200),
          duration: seconds,
          inPoint: 0,
          outPoint: seconds,
          rate: 1,
          volume: 1,
          fadeIn: 0,
          fadeOut: 0,
          caption: '',
        };
        if (!validClip(c)) throw new Error(t('片段参数或时间线长度超出范围。'));
        clips.push(c);
        batch.push({ owner, id: assetId, blob: file });
      }
      const next = { ...timeline, clips: [...timeline.clips, ...clips] };
      if (duration(next) > timelineLimits.seconds)
        throw new Error(t('片段参数或时间线长度超出范围。'));
      signal.throwIfAborted();
      additions.current.push(...batch);
      setAssets((old) => new Map([...old, ...batch.map((a) => [a.id, a.blob] as const)]));
      change(next);
      setSelected(clips[0]?.id ?? selected);
    });
  }
  function reorder(delta: number) {
    const dest = index + delta;
    if (dest < 0 || dest >= timeline.clips.length) return;
    const clips = [...timeline.clips];
    [clips[index], clips[dest]] = [clips[dest]!, clips[index]!];
    change({ ...timeline, clips });
  }
  function at(time: number) {
    const v = video.current;
    if (v && clip) {
      pause();
      v.currentTime = time;
      setPosition(time);
    }
  }
  async function play() {
    const v = video.current;
    if (!v || !clip) return;
    try {
      setError('');
      if (v.currentTime < clip.inPoint || v.currentTime >= clip.outPoint - 0.02)
        v.currentTime = clip.inPoint;
      v.volume = gainAt(clip, v.currentTime);
      v.playbackRate = clip.rate;
      v.preservesPitch = false;
      await v.play();
      setPlaying(true);
    } catch (e) {
      chain.current = false;
      setError(errorMessage(e));
    }
  }
  function ready() {
    const v = video.current;
    if (!v || !clip) return;
    if (v.dataset.timelineReady) return;
    v.dataset.timelineReady = '1';
    v.currentTime = clip.inPoint;
    setPosition(clip.inPoint);
    v.playbackRate = clip.rate;
    v.preservesPitch = false;
    if (canvas.current) paintClip(canvas.current, v, clip);
    if (chain.current) void play();
  }
  async function output(kind: Output) {
    await task(async (signal) => {
      if (!clip || !blob) return;
      const name = (timeline.title.trim() || t('时间线'))
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
        .slice(0, 72);
      if (kind === 'srt' || kind === 'vtt') {
        downloadBlob(
          new Blob([subtitles(timeline, kind === 'srt')], { type: 'text/plain;charset=utf-8' }),
          name + '.' + kind,
        );
        return;
      }
      if (kind === 'frame' || kind === 'editor') {
        const image = await frameImage(timeline, clip, blob, position, signal);
        signal.throwIfAborted();
        if (kind === 'frame') downloadBlob(image, name + '.png');
        else {
          if (dirty) await persist();
          signal.throwIfAborted();
          if (await onEdit(new File([image], name + '.png', { type: 'image/png' }))) onClose();
        }
        return;
      }
      if (kind === 'audio' && duration(timeline) * 48000 * 4 + 44 > 8 * 1024 * 1024)
        throw new Error(t('工作文档的音频附件最多 8 MiB，请缩短片段。'));
      const result =
        kind === 'video'
          ? await timelineVideo(timeline, assets, signal, setProgress)
          : await timelineWav(timeline, assets, signal, setProgress);
      signal.throwIfAborted();
      if (kind === 'audio' && projectId) {
        const body = new FormData();
        body.append('file', result, name + '.wav');
        await api('/projects/' + projectId + '/office-audio', { method: 'POST', body, signal });
        signal.throwIfAborted();
        setNotice(t('音轨已存入项目，可在文档中插入。'));
      } else
        downloadBlob(
          result,
          name + (kind === 'wav' ? '.wav' : result.type === 'video/mp4' ? '.mp4' : '.webm'),
        );
    });
  }
  const canClose = async () => {
    if (busy) return false;
    if (!dirty) return true;
    try {
      await persist();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };
  return (
    <Modal
      title={t('音视频剪辑')}
      subtitle={t('时间线与原素材保存在此设备的当前账号下。')}
      wide
      className="studio-dialog"
      onClose={onClose}
      canClose={canClose}
    >
      <div className="timeline-studio">
        <fieldset disabled={busy}>
          <div className="inline-actions">
            <label className="field">
              {t('本机时间线')}
              <select
                aria-label={t('本机时间线')}
                value={works.some((w) => w.id === timeline.id) ? timeline.id : ''}
                onChange={(e) => void open(e.target.value)}
              >
                <option value="">{t('新时间线')}</option>
                {works.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.title} · V{w.version}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('作品名称')}
              <input
                maxLength={120}
                value={timeline.title}
                onChange={(e) => change({ ...timeline, title: e.target.value })}
              />
            </label>
            <label className="field">
              {t('画布比例')}
              <select
                aria-label={t('画布比例')}
                value={timeline.format}
                onChange={(e) =>
                  change({ ...timeline, format: e.target.value as Timeline['format'] })
                }
              >
                <option value="wide">16∶9</option>
                <option value="portrait">9∶16</option>
                <option value="square">1∶1</option>
              </select>
            </label>
            <button
              type="button"
              className="text-button"
              onClick={() => void task(() => persist())}
              disabled={!dirty}
            >
              {t('保存时间线')}
            </button>
            {timeline.version > 0 && (
              <button
                type="button"
                className="text-button"
                onClick={() => void task(() => persist(true))}
              >
                {t('另存副本')}
              </button>
            )}
          </div>
          <label className="office-upload">
            {t('添加视频或音频')}
            <input
              aria-label={t('添加视频或音频')}
              type="file"
              multiple
              accept="video/*,audio/*"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length) void addFiles(files);
              }}
            />
          </label>
          <small>{t('每段最多 96 MiB，共 48 段、10 分钟。')}</small>
          {clip && (
            <>
              <div className="timeline-workspace">
                <div>
                  <canvas
                    className="timeline-screen"
                    width={width}
                    height={height}
                    ref={canvas}
                    aria-label={t('时间线画面')}
                  />
                  <video
                    key={clip.id + url}
                    className="timeline-decoder"
                    ref={video}
                    src={url || undefined}
                    playsInline
                    preload="auto"
                    onLoadedData={ready}
                    onSeeked={() => {
                      if (canvas.current && video.current) {
                        paintClip(canvas.current, video.current, clip);
                      }
                    }}
                  />
                  <input
                    type="range"
                    className="timeline-seek"
                    aria-label={t('片段播放位置')}
                    min={clip.inPoint}
                    max={clip.outPoint}
                    step=".01"
                    value={Math.min(clip.outPoint, Math.max(clip.inPoint, position))}
                    onChange={(e) => at(Number(e.target.value))}
                  />
                  <div className="inline-actions">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        if (playing) pause();
                        else {
                          chain.current = true;
                          void play();
                        }
                      }}
                    >
                      {t(playing ? '暂停' : '播放时间线')}
                    </button>
                    <label className="field">
                      {t('定位到秒')}
                      <input
                        type="number"
                        min={clip.inPoint}
                        max={clip.outPoint}
                        step=".01"
                        value={timeEntry ?? position.toFixed(2)}
                        onChange={(e) => setTimeEntry(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={(e) => {
                          const value = e.target.valueAsNumber;
                          if (timeEntry !== null && Number.isFinite(value))
                            at(Math.max(clip.inPoint, Math.min(clip.outPoint, value)));
                          setTimeEntry(null);
                        }}
                      />
                    </label>
                    <output>{duration(timeline).toFixed(2)} s</output>
                    <button
                      type="button"
                      className="text-button"
                      disabled={
                        position - clip.inPoint < 0.05 ||
                        clip.outPoint - position < 0.05 ||
                        timeline.clips.length >= timelineLimits.clips
                      }
                      onClick={() => {
                        const parts = splitClip(clip, position);
                        if (parts)
                          change({
                            ...timeline,
                            clips: [
                              ...timeline.clips.slice(0, index),
                              ...parts,
                              ...timeline.clips.slice(index + 1),
                            ],
                          });
                      }}
                    >
                      {t('在播放处分割')}
                    </button>
                  </div>
                </div>
                <div className="timeline-inspect">
                  <div className="timeline-params">
                    {(
                      [
                        ['inPoint', '入点（秒）', 0, clip.outPoint - 0.05],
                        ['outPoint', '出点（秒）', clip.inPoint + 0.05, clip.duration],
                        ['rate', '播放速度', 0.25, 4],
                        ['volume', '音量', 0, 1],
                        ['fadeIn', '淡入（秒）', 0, 30],
                        ['fadeOut', '淡出（秒）', 0, 30],
                      ] as const
                    ).map(([key, label, min, max]) => (
                      <label key={key} className="field">
                        {t(label)}
                        <input
                          type="number"
                          step="any"
                          min={min}
                          max={max}
                          key={clip.id + clip[key]}
                          defaultValue={Number(clip[key].toFixed(3))}
                          onBlur={(e) => {
                            if (
                              e.target.value !== '' &&
                              Number(e.target.value) !== Number(clip[key].toFixed(3))
                            )
                              edit({ [key]: Number(e.target.value) });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  <TimelinePrecision key={clip.id} timeline={timeline} index={index} position={position} seek={at} update={edit} change={change}/>
                  <label className="field">
                    {t('片段字幕')}
                    <textarea
                      value={clip.caption}
                      maxLength={300}
                      onChange={(e) => edit({ caption: e.target.value })}
                    />
                  </label>
                </div>
              </div>
              <div className="timeline-strip" aria-label={t('片段顺序')}>
                {timeline.clips.map((c, i) => (
                  <button
                    type="button"
                    key={c.id}
                    aria-pressed={c.id === clip.id}
                    onClick={() => {
                      pause();
                      setSelected(c.id);
                    }}
                  >
                    {i + 1} · {c.name} <small>{clipLength(c).toFixed(2)} s</small>
                  </button>
                ))}
              </div>
              <div className="inline-actions">
                <button
                  type="button"
                  className="text-button"
                  disabled={index <= 0}
                  onClick={() => reorder(-1)}
                >
                  {t('前移片段')}
                </button>
                <button
                  type="button"
                  className="text-button"
                  disabled={index === timeline.clips.length - 1}
                  onClick={() => reorder(1)}
                >
                  {t('后移片段')}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    change({ ...timeline, clips: timeline.clips.filter((c) => c.id !== clip.id) });
                    setSelected('');
                  }}
                >
                  {t('移除片段')}
                </button>
                <ChoiceSelect<Output | ''>
                  value=""
                  ariaLabel={t('交付时间线')}
                  placeholder={t('交付时间线')}
                  size="compact"
                  onValueChange={(v) => {
                    if (v) void output(v);
                  }}
                  options={[
                    ...(recordingType()
                      ? [{ value: 'video' as const, label: t('导出带声视频') }]
                      : []),
                    { value: 'wav', label: 'WAV' },
                    { value: 'srt', label: 'SRT' },
                    { value: 'vtt', label: 'WebVTT' },
                    { value: 'frame', label: t('导出当前帧 PNG') },
                    { value: 'editor', label: t('在修图中打开当前帧') },
                    ...(projectId ? [{ value: 'audio' as const, label: t('将音轨存入项目') }] : []),
                  ]}
                />
              </div>
            </>
          )}
          {timeline.version > 1 && (
            <details>
              <summary>{t('时间线历史版本')}</summary>
              <div className="inline-actions">
                <input
                  aria-label={t('版本号')}
                  type="number"
                  min={1}
                  max={timeline.version}
                  value={historyVersion || timeline.version}
                  onChange={(e) => setHistoryVersion(Number(e.target.value))}
                />
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    void task(async (signal) => {
                      const previous = await readTimelineVersion(timeline, historyVersion);
                      if (!previous) throw new Error(t('版本不存在'));
                      const media = await readTimelineAssets(previous);
                      signal.throwIfAborted();
                      additions.current = [];
                      setAssets(media);
                      change({ ...previous, version: timeline.version });
                    })
                  }
                >
                  {t('将此版本载入草稿')}
                </button>
              </div>
            </details>
          )}
        </fieldset>
        {busy && (
          <div className="inline-actions">
            <progress max={1} value={progress || undefined} />
            <button type="button" className="text-button" onClick={() => run.current?.abort()}>
              {t('取消')}
            </button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        <InlineError message={error} />
      </div>
    </Modal>
  );
}
