import { type ButtonHTMLAttributes, useContext, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChatCircleDots,
  Images,
  FileText,
  ChartBar,
  PresentationChart,
  Play,
  Pause,
  SpeakerHigh,
  SpeakerSlash,
  Browser,
} from '@phosphor-icons/react';
import { ThemeContext } from '../components/ThemeSwitch';
import { useLocale } from '../i18n';
import { ExhibitDialog, reviewCapture } from './AboutEffects';
import { overviewLibrary } from './overview-library';
import { projectStory } from './project-story-copy';
import './project-story.css';

const shore = '/about/stories/shore.webp';
const poster = '/about/review/editions/surf-cover.webp';
const tools = [
  ['brief', FileText],
  ['data', ChartBar],
  ['presentation', PresentationChart],
  ['web', Browser],
] as const;
function useExhibit() {
  const locale = useLocale();
  const copy = projectStory[locale];
  const theme = useContext(ThemeContext)?.theme ?? 'light';
  const [open, setOpen] = useState<{ name: string; title: string }>();
  const url = (name: string) => reviewCapture('editions/' + name + '-' + locale, theme);
  return {
    copy,
    url,
    setOpen,
    dialog: open && (
      <ExhibitDialog
        item={{ title: open.title, src: url(open.name) }}
        closeLabel={copy.close}
        onClose={() => setOpen(undefined)}
      />
    ),
  };
}

export function ProjectStory() {
  const { copy, setOpen, dialog } = useExhibit();
  return (
    <section
      id="create"
      aria-labelledby="edition-title"
      className="overview-section edition-section"
      data-product-section="editions"
    >
      <div className="overview-container">
        <div className="overview-section-heading">
          <h2 id="edition-title" data-scroll-reveal>
            {copy.title[0]}
            <br />
            {copy.title[1]}
          </h2>
          <p className="overview-body" data-scroll-reveal>
            {copy.intro}
          </p>
        </div>
        <div className="edition-layout">
          <div className="edition-print" role="img" aria-label={copy.alt} data-scroll-reveal>
            <div className="edition-poster">
              <img src="/about/stories/generated-lighthouse.webp" alt="" loading="lazy" />
              <span>{copy.poster}</span>
            </div>
            <div className="edition-book">
              <div className="edition-left">
                <img src={shore} alt="" loading="lazy" />
                <span>01</span>
              </div>
              <div className="edition-right">
                <div>
                  {copy.edition}
                  <span>01 — 03</span>
                </div>
                <strong>{copy.feature}</strong>
                <p>{copy.text}</p>
                <img loading="lazy" src="/about/stories/railway.webp" alt="" />
                <span>02</span>
              </div>
            </div>
          </div>
          <div className="edition-tools" data-scroll-reveal>
            {tools.map(([name, Icon], i) => (
              <button
                type="button"
                key={name}
                aria-haspopup="dialog"
                onClick={() => setOpen({ name, title: copy.views[i]![0] })}
              >
                <Icon size={23} aria-hidden="true" />
                <span>
                  <strong>{copy.views[i]![0]}</strong>
                  <span>{copy.views[i]![1]}</span>
                </span>
                <ArrowUpRight size={18} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
        <CoastFilm />
      </div>
      {dialog}
    </section>
  );
}

const duration = 10;
const formatTime = (seconds: number) => '00:' + seconds.toFixed(1).padStart(4, '0');
const percent = (seconds: number) => (100 * seconds) / duration + '%';

// Touch drags can suppress the next compatibility click. Use the tap itself once,
// leaving native clicks available to the keyboard, mouse and assistive technology.
function usePlayerAction(run: () => void): ButtonHTMLAttributes<HTMLButtonElement> {
  const tapped = useRef(false);
  return {
    onPointerDown(event) {
      if (event.isPrimary) tapped.current = false;
    },
    onPointerUp(event) {
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      const target = document.elementFromPoint(event.clientX, event.clientY);
      if (!event.currentTarget.contains(target)) return;
      tapped.current = true;
      run();
    },
    onClick(event) {
      if (!tapped.current || event.detail === 0) run();
      tapped.current = false;
    },
  };
}

function CoastFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(duration);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = projectStory[useLocale()];
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const hide = () => {
      if (document.hidden) v.pause();
    };
    const header = v.closest('.product-overview-root')?.querySelector('.overview-header');
    const observer =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            ([entry]) => {
              if (entry && entry.intersectionRatio < 0.15 && !v.matches(':fullscreen')) v.pause();
            },
            { threshold: 0.15, rootMargin: '-' + (header?.clientHeight ?? 0) + 'px 0px 0px' },
          )
        : null;
    observer?.observe(v);
    document.addEventListener('visibilitychange', hide);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', hide);
      v.pause();
    };
  }, [failed]);
  useEffect(() => {
    const v = video.current;
    if (!v || !playing) return;
    let frame = 0;
    function sync() {
      if (!v || v.paused) return;
      if (v.currentTime >= end) {
        v.pause();
        v.currentTime = end;
        setTime(end);
        return;
      }
      setTime(v.currentTime);
      frame = requestAnimationFrame(sync);
    }
    frame = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(frame);
  }, [playing, end]);

  const seek = (seconds: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = seconds;
    setTime(seconds);
  };
  const toggle = async () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused) {
      v.pause();
      return;
    }
    if (v.currentTime >= end - 0.03 || v.currentTime < start) v.currentTime = start;
    try {
      await v.play();
    } catch {
      if (v.error) setFailed(true);
    }
  };
  const playAction = usePlayerAction(toggle);
  const soundAction = usePlayerAction(() => {
    const v = video.current;
    if (v) v.muted = !v.muted;
  });
  const handle = (edge: 'start' | 'end') => {
    const first = edge === 'start';
    const seconds = first ? start : end;
    const min = first ? 0 : start + 1.2,
      max = first ? end - 1.2 : duration;
    const update = (next: number) => {
      const value = Number(Math.max(min, Math.min(max, next)).toFixed(1));
      if (first) setStart(value);
      else setEnd(value);
      seek(value);
    };
    return (
      <button
        type="button"
        className="edition-handle"
        style={{ left: percent(seconds) }}
        role="slider"
        aria-label={copy.player[edge]}
        aria-valuemin={Number(min.toFixed(1))}
        aria-valuemax={Number(max.toFixed(1))}
        aria-valuenow={seconds}
        aria-valuetext={formatTime(seconds)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          seek(seconds);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = e.currentTarget.parentElement!.getBoundingClientRect();
          update(((e.clientX - box.x) / box.width) * duration);
        }}
        onKeyDown={(e) => {
          const keys: Record<string, number> = {
            ArrowLeft: seconds - 0.1,
            ArrowDown: seconds - 0.1,
            ArrowRight: seconds + 0.1,
            ArrowUp: seconds + 0.1,
            Home: min,
            End: max,
            PageUp: seconds + 1,
            PageDown: seconds - 1,
          };
          const next = keys[e.key];
          if (next === undefined) return;
          e.preventDefault();
          update(next);
        }}
      />
    );
  };
  return (
    <div className="edition-film" id="video" data-scroll-reveal>
      <div className="overview-section-copy">
        <h2>{copy.clip}</h2>
        <p className="overview-body">{failed ? copy.transcript : copy.clipIntro}</p>
        {!failed && (
          <div className="edition-cut">
            <div className="edition-bar">
              <img src="/about/review/editions/surf-strip.webp" loading="lazy" alt="" />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background:
                    'linear-gradient(90deg, #05091099 ' +
                    percent(start) +
                    ', transparent ' +
                    percent(start) +
                    ' ' +
                    percent(end) +
                    ', #05091099 ' +
                    percent(end) +
                    ')',
                }}
              />
              <div
                className="edition-selection"
                style={{ left: percent(start), right: percent(duration - end) }}
              />
              <i style={{ left: percent(time) }} />
              <input
                type="range"
                min={0}
                max={duration}
                step={0.05}
                value={time}
                aria-label={copy.film}
                aria-valuetext={formatTime(time)}
                onChange={(e) =>
                  seek(Math.max(start, Math.min(end, e.currentTarget.valueAsNumber)))
                }
              />
              {handle('start')}
              {handle('end')}
            </div>
            <div className="edition-time">
              <span>
                {formatTime(start)} — {formatTime(end)}
              </span>
              <button
                type="button"
                disabled={start === 0 && end === duration}
                onClick={() => {
                  setStart(0);
                  setEnd(duration);
                  seek(0);
                }}
              >
                {copy.player.reset}
              </button>
            </div>
          </div>
        )}
        <a className="edition-credit" href="/about/review/editions/film-credits.txt">
          {copy.player.credit} · CC BY-SA 4.0
        </a>
      </div>
      {failed ? (
        <img alt={copy.film} src={poster} loading="lazy" />
      ) : (
        <div className="edition-player" data-playing={playing}>
          <video
            ref={video}
            playsInline
            preload="metadata"
            aria-label={copy.film}
            aria-describedby="edition-transcript"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
            onEnded={() => setTime(end)}
            onError={() => setFailed(true)}
            poster={poster}
          >
            <source src="/about/review/editions/surf.webm" type="video/webm" />
            <source src="/about/review/editions/surf.mp4" type="video/mp4" />
          </video>
          <button
            type="button"
            className="edition-play"
            aria-label={playing ? copy.player.pause : copy.player.play}
            {...playAction}
          >
            {playing ? (
              <Pause size={24} weight="fill" aria-hidden />
            ) : (
              <Play size={24} weight="fill" aria-hidden />
            )}
          </button>
          <button
            type="button"
            className="edition-sound"
            aria-label={muted ? copy.player.unmute : copy.player.mute}
            {...soundAction}
          >
            {muted ? <SpeakerSlash size={20} aria-hidden /> : <SpeakerHigh size={20} aria-hidden />}
          </button>
        </div>
      )}
      <span className="sr-only" id="edition-transcript">
        {copy.transcript}
      </span>
    </div>
  );
}

const channels = ['messages', 'feed', 'inbox', 'contacts', 'groups', 'discover'];
// Negative entries are photographs, non-negative entries are live app captures.
const lanes = [
  [-1, 0, -2, 3, -3],
  [4, -4, 1, -5, -6],
  [-7, 5, -8, 2, -9],
];

export function SocialStory() {
  const { copy, url, dialog, setOpen } = useExhibit();
  const locale = useLocale();
  const { community } = overviewLibrary(locale);
  const [photo, setPhoto] = useState<(typeof community)[number]>();
  const wall = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const titles = [copy.messages, copy.feed, ...copy.channels];

  const show = (i: number) => setOpen({ name: channels[i] + '-phone', title: titles[i]! });
  useEffect(() => {
    const node = wall.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      node.toggleAttribute('data-visible', !!entry?.isIntersecting);
      if (entry?.isIntersecting) setSeen(true);
    });
    observer.observe(node);
    // Make offscreen Tab stops visible before the browser scrolls to focus them.
    // Restoring pointer focus after closing a preview must not reposition the tile.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') node.removeAttribute('data-pointer');
    };
    document.addEventListener('keydown', onKey);
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <section className="edition-social" id="social" aria-labelledby="edition-social-title">
      <div className="overview-section-copy" data-scroll-reveal>
        <h2 id="edition-social-title">
          {copy.social[0]}
          <br />
          {copy.social[1]}
        </h2>
        <p className="overview-body">{copy.friends}</p>
        <div className="edition-pair">
          {[ChatCircleDots, Images].map((Icon, i) => (
            <button key={i} type="button" aria-haspopup="dialog" onClick={() => show(i)}>
              <Icon size={19} /> {titles[i]} <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
      </div>
      <div className="social-wall" ref={wall} data-scroll-reveal data-paused={!!(photo || dialog)}>
        <div className="social-plane">
          {lanes.map((items, lane) => (
            <div className="social-lane" key={lane}>
              {items.map((i) => {
                const picture = i < 0 ? community[-i - 1] : undefined;
                const src = picture?.image ?? url(channels[i] + '-phone');
                const alt = picture?.title ?? titles[i]!;
                return (
                  <button
                    key={i}
                    type="button"
                    className={picture ? 'social-print' : 'social-screen'}
                    aria-haspopup="dialog"
                    aria-label={copy.enlarge + ' · ' + alt}
                    onPointerDown={() => wall.current?.setAttribute('data-pointer', '')}
                    onClick={() => (picture ? setPhoto(picture) : show(i))}
                  >
                    <img
                      src={src}
                      alt={alt}
                      loading={seen ? 'eager' : 'lazy'}
                      decoding="async"
                      draggable={false}
                    />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {dialog}
      {photo && (
        <ExhibitDialog
          item={{ src: photo.image, title: photo.title }}
          closeLabel={copy.close}
          onClose={() => setPhoto(undefined)}
        />
      )}
    </section>
  );
}
