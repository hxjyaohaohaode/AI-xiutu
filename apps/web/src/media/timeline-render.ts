import {
  clipLength,
  duration,
  gainAt,
  timelineSize,
  timelineFps,
  type Clip,
  type Timeline,
} from './timeline-model';
const abortError = () => new DOMException('Cancelled', 'AbortError');
function waitEvent(target: EventTarget, type: string, signal: AbortSignal) {
  return new Promise<void>((yes, no) => {
    signal.throwIfAborted();
    const cleanup = () => {
      target.removeEventListener(type, ok);
      target.removeEventListener('error', fail);
      signal.removeEventListener('abort', abort);
    };
    const ok = () => {
        cleanup();
        yes();
      },
      fail = () => {
        cleanup();
        no(new Error('浏览器无法解码此媒体。'));
      },
      abort = () => {
        cleanup();
        no(signal.reason ?? abortError());
      };
    target.addEventListener(type, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
    signal.addEventListener('abort', abort, { once: true });
  });
}
function release(node: HTMLVideoElement, url: string) {
  node.pause();
  node.removeAttribute('src');
  node.load();
  URL.revokeObjectURL(url);
}
async function load(blob: Blob, signal: AbortSignal) {
  const node = document.createElement('video'),
    url = URL.createObjectURL(blob);
  node.playsInline = true;
  node.preload = 'auto';
  node.preservesPitch = false;
  try {
    const ready = waitEvent(
      node,
      'loadeddata',
      AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    );
    node.src = url;
    await ready;
    if (!Number.isFinite(node.duration)) {
      // Local Matroska/WebM recordings can omit their duration. Ask the decoder for its last frame.
      const moved = waitEvent(node, 'seeked', AbortSignal.any([signal, AbortSignal.timeout(8000)]));
      node.currentTime = 1e8;
      await moved;
    }
    const seconds = Number.isFinite(node.duration) ? node.duration : node.currentTime;
    if (
      !Number.isFinite(seconds) ||
      seconds <= 0 ||
      seconds > 24 * 3600 ||
      node.videoWidth * node.videoHeight > 16_777_216
    )
      throw new Error('素材时长或画面尺寸超出处理范围。');
    return { node, seconds, close: () => release(node, url) };
  } catch (e) {
    release(node, url);
    throw e;
  }
}
export async function probeMedia(blob: Blob, signal: AbortSignal) {
  const source = await load(blob, signal);
  try {
    return source.seconds;
  } finally {
    source.close();
  }
}
async function seek(node: HTMLVideoElement, time: number, signal: AbortSignal) {
  if (Math.abs(node.currentTime - time) < 0.001 && !node.seeking) return;
  const ready = waitEvent(node, 'seeked', AbortSignal.any([signal, AbortSignal.timeout(10000)]));
  node.currentTime = time;
  await ready;
}
export function paintClip(canvas: HTMLCanvasElement, node: HTMLVideoElement, clip: Clip) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境无法导出图像。');
  const w = canvas.width,
    h = canvas.height;
  ctx.fillStyle = '#161918';
  ctx.fillRect(0, 0, w, h);
  if (node.videoWidth && node.readyState >= 2) {
    const scale = Math.min(w / node.videoWidth, h / node.videoHeight),
      dw = node.videoWidth * scale,
      dh = node.videoHeight * scale;
    ctx.drawImage(node, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  if (clip.caption.trim()) {
    const size = Math.round(Math.min(w, h) * 0.048);
    ctx.font = '600 ' + size + 'px system-ui, sans-serif';
    const lines: string[] = [];
    let line = '';
    for (const ch of clip.caption.trim()) {
      if (ch === '\n' || (line && ctx.measureText(line + ch).width > w * 0.86)) {
        lines.push(line);
        line = '';
      }
      if (ch !== '\n') line += ch;
    }
    if (line) lines.push(line);
    const step = size * 1.3,
      y = h * 0.93 - (lines.length - 1) * step;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (const [index, text] of lines.entries()) {
      const width = ctx.measureText(text).width,
        base = y + index * step;
      ctx.fillStyle = 'rgba(0,0,0,.68)';
      ctx.fillRect((w - width) / 2 - size * 0.4, base - size, width + size * 0.8, step);
      ctx.fillStyle = 'white';
      ctx.fillText(text, w / 2, base);
    }
  }
}
export async function frameImage(
  t: Timeline,
  clip: Clip,
  blob: Blob,
  time: number,
  signal: AbortSignal,
) {
  const source = await load(blob, signal);
  try {
    await seek(source.node, Math.min(clip.outPoint - 0.001, Math.max(clip.inPoint, time)), signal);
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = timelineSize(t.format);
    paintClip(canvas, source.node, clip);
    return await new Promise<Blob>((yes, no) =>
      canvas.toBlob((b) => (b ? yes(b) : no(new Error('当前环境无法导出图像。'))), 'image/png'),
    );
  } finally {
    source.close();
  }
}
export function recordingType() {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  )
    return '';
  return (
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(
      (x) => MediaRecorder.isTypeSupported(x),
    ) ?? ''
  );
}
export async function timelineVideo(
  t: Timeline,
  assets: Map<string, Blob>,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const type = recordingType();
  if (!type || !t.clips.length) throw new Error('当前浏览器无法录制时间线。');
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = timelineSize(t.format);
  const audio = new AudioContext(),
    dest = audio.createMediaStreamDestination(),
    stream = canvas.captureStream(timelineFps);
  dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  const abort = new AbortController(),
    runtime = AbortSignal.any([
      signal,
      abort.signal,
      AbortSignal.timeout(Math.ceil((duration(t) + 120) * 1000)),
    ]);
  const chunks: Blob[] = [],
    total = duration(t);
  let recorded = 0,
    bytes = 0;
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4000000 });
  const stopped = new Promise<void>((yes, no) => {
    recorder.onstop = () => yes();
    recorder.onerror = () => {
      const error = new Error('视频编码器停止工作。');
      abort.abort(error);
      no(error);
    };
  });
  void stopped.catch(() => {});
  recorder.ondataavailable = (e) => {
    if (!e.data.size) return;
    bytes += e.data.size;
    if (bytes > 256 * 1024 * 1024) {
      abort.abort(new Error('导出文件超过本机处理范围。'));
      return;
    }
    chunks.push(e.data);
  };
  const hidden = () => {
    if (document.hidden) abort.abort(new Error('请保持工作台可见后重新导出视频。'));
  };
  document.addEventListener('visibilitychange', hidden);
  try {
    await audio.resume();
    for (const clip of t.clips) {
      runtime.throwIfAborted();
      const blob = assets.get(clip.assetId);
      if (!blob) throw new Error('时间线的原素材不可读取。');
      const source = await load(blob, runtime),
        node = source.node,
        channel = audio.createMediaElementSource(node),
        gain = audio.createGain();
      channel.connect(gain).connect(dest);
      node.playbackRate = clip.rate;
      node.preservesPitch = false;
      try {
        await seek(node, clip.inPoint, runtime);
        paintClip(canvas, node, clip);
        gain.gain.value = gainAt(clip, clip.inPoint);
        if (recorder.state === 'inactive') recorder.start(250);
        else if (recorder.state === 'paused') recorder.resume();
        await node.play();
        await new Promise<void>((yes, no) => {
          let frame = 0;
          const stop = () => {
            cancelAnimationFrame(frame);
            runtime.removeEventListener('abort', cancel);
            node.removeEventListener('error', failure);
          };
          const cancel = () => {
              stop();
              no(runtime.reason ?? abortError());
            },
            failure = () => {
              stop();
              no(new Error('浏览器无法解码此媒体。'));
            };
          const draw = () => {
            if (runtime.aborted) {
              cancel();
              return;
            }
            if (node.ended || node.currentTime >= clip.outPoint) {
              stop();
              yes();
              return;
            }
            paintClip(canvas, node, clip);
            gain.gain.value = gainAt(clip, node.currentTime);
            progress(
              Math.min(1, (recorded + (node.currentTime - clip.inPoint) / clip.rate) / total),
            );
            frame = requestAnimationFrame(draw);
          };
          runtime.addEventListener('abort', cancel, { once: true });
          node.addEventListener('error', failure, { once: true });
          draw();
        });
        recorder.pause();
        recorded += clipLength(clip);
      } finally {
        node.pause();
        channel.disconnect();
        gain.disconnect();
        source.close();
      }
    }
    runtime.throwIfAborted();
    recorder.stop();
    await stopped;
    runtime.throwIfAborted();
    if (!chunks.length) throw new Error('视频编码器停止工作。');
    progress(1);
    return new Blob(chunks, { type: recorder.mimeType.split(';')[0] });
  } finally {
    document.removeEventListener('visibilitychange', hidden);
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((tr) => tr.stop());
    await audio.close();
  }
}
export async function timelineWav(
  t: Timeline,
  assets: Map<string, Blob>,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const rate = 48000,
    frames = Math.round(duration(t) * rate);
  if (!frames || frames > rate * 240) throw new Error('WAV 混音最长支持 4 分钟。');
  const audio = new AudioContext({ sampleRate: rate }),
    out = new ArrayBuffer(44 + frames * 4),
    v = new DataView(out);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + frames * 4, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, frames * 4, true);
  let offset = 0,
    time = 0;
  try {
    for (const clip of t.clips) {
      signal.throwIfAborted();
      if (clip.duration > 600) throw new Error('音频解码最多支持 10 分钟的单个素材。');
      const blob = assets.get(clip.assetId);
      if (!blob) throw new Error('时间线的原素材不可读取。');
      const sound = await audio.decodeAudioData(await blob.arrayBuffer()).catch(() => {
        throw new Error('此素材没有可解码的音轨。');
      });
      const channels = [
        sound.getChannelData(0),
        sound.getChannelData(Math.min(1, sound.numberOfChannels - 1)),
      ];
      time += clipLength(clip);
      const end = Math.min(frames, Math.round(time * rate)),
        start = offset;
      for (; offset < end; offset++) {
        const pos = clip.inPoint + ((offset - start) * clip.rate) / rate,
          idx = pos * sound.sampleRate,
          j = Math.floor(idx),
          frac = idx - j,
          gain = gainAt(clip, pos);
        for (let c = 0; c < 2; c++) {
          const ch = channels[c]!,
            v1 = ch[j] ?? 0,
            v2 = ch[j + 1] ?? v1,
            s = Math.max(-1, Math.min(1, (v1 + (v2 - v1) * frac) * gain));
          v.setInt16(44 + offset * 4 + c * 2, Math.round(s * (s < 0 ? 32768 : 32767)), true);
        }
      }
      progress(offset / frames);
    }
    signal.throwIfAborted();
    return new Blob([out], { type: 'audio/wav' });
  } finally {
    await audio.close();
  }
}
