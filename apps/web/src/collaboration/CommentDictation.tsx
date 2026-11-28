import { useEffect, useRef, useState } from 'react';
import { Microphone, Stop } from '@phosphor-icons/react';
import { t, useLocale } from '../i18n';

type SpeechResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type SpeechEngine = {
  processLocally: boolean;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type SpeechConstructor = {
  new (): SpeechEngine;
  available(options: { langs: string[]; processLocally: true }): Promise<string>;
  install?(options: { langs: string[]; processLocally: true }): Promise<boolean>;
};

export function CommentDictation({ onText, disabled, onPreview, onActiveChange, className = 'comment-dictation' }: {
  onText(text: string): void;
  disabled?: boolean;
  onPreview?(text: string): void;
  onActiveChange?(active: boolean): void;
  className?: string;
}) {
  const locale = useLocale();
  const active = useRef(false);
  const engine = useRef<SpeechEngine | null>(null);
  const latest = useRef({ onText, onPreview, onActiveChange });
  latest.current = { onText, onPreview, onActiveChange };
  const admission = useRef(0);
  const [state, setState] = useState<'idle' | 'loading' | 'recording' | 'finishing'>('idle');
  const [message, setMessage] = useState('');
  const [canInstall, setCanInstall] = useState(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      admission.current++;
      const recognition = engine.current;
      engine.current = null;
      recognition?.abort();
      latest.current.onPreview?.('');
      latest.current.onActiveChange?.(false);
    };
  }, []);
  useEffect(() => {
    if (!disabled) return;
    admission.current++;
    const recognition = engine.current;
    engine.current = null;
    recognition?.abort();
    setState('idle');
    latest.current.onPreview?.('');
    latest.current.onActiveChange?.(false);
  }, [disabled]);
  async function start(install = false) {
    if (engine.current || state !== 'idle') return;
    const generation = ++admission.current;
    const owns = () => active.current && admission.current === generation;
    setMessage('');
    setCanInstall(false);
    setState('loading');
    latest.current.onActiveChange?.(true);
    const browser = window as Window & { SpeechRecognition?: SpeechConstructor; webkitSpeechRecognition?: SpeechConstructor };
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    try {
      if (!Speech?.available) throw new Error(t('当前浏览器不支持本机语音输入。'));
      const languages = { langs: [locale], processLocally: true as const };
      if (install && !await Speech.install?.(languages)) throw new Error(t('此语言的本机语音包暂不可用。'));
      const availability = await Speech.available(languages);
      if (!owns()) return;
      if (availability !== 'available') {
        setCanInstall(!!Speech.install && ['downloadable', 'downloading'].includes(availability));
        throw new Error(t('此语言的本机语音包暂不可用。'));
      }
      const recognition = new Speech();
      if (!('processLocally' in recognition)) throw new Error(t('当前浏览器不支持本机语音输入。'));
      recognition.processLocally = true;
      if (recognition.processLocally !== true) throw new Error(t('无法启用本机语音输入。'));
      recognition.lang = locale;
      recognition.continuous = !!latest.current.onPreview;
      recognition.interimResults = !!latest.current.onPreview;
      engine.current = recognition;
      let finalText = '';
      recognition.onresult = ({ results }) => {
        if (!owns()) return;
        const items = Array.from(results);
        const transcript = (entries: SpeechResult[]) => entries.map((item) => item[0]?.transcript ?? '').join(' ').trim();
        finalText = transcript(items.filter((item) => item.isFinal !== false));
        latest.current.onPreview?.(transcript(items));
      };
      recognition.onerror = ({ error }) => {
        if (owns() && error !== 'aborted') setMessage(t('语音输入未完成，请检查麦克风或继续键入。'));
      };
      recognition.onend = () => {
        if (!owns()) return;
        engine.current = null;
        setState('idle');
        latest.current.onPreview?.('');
        if (finalText) latest.current.onText(finalText);
        latest.current.onActiveChange?.(false);
      };
      recognition.start();
      setState('recording');
    } catch (error) {
      if (owns()) {
        engine.current = null;
        setState('idle');
        latest.current.onActiveChange?.(false);
        setMessage(error instanceof Error ? error.message : t('无法开启语音输入。'));
      }
    }
  }
  const label = t(state === 'recording' ? '结束语音输入' : '语音输入');
  return (
    <>
      <button type="button" className={className} aria-label={label} title={label}
        aria-pressed={state === 'recording'} disabled={disabled || state === 'loading' || state === 'finishing'}
        onClick={() => {
          if (state !== 'recording') return void start();
          setState('finishing');
          engine.current?.stop();
        }}>
        {state === 'recording' ? <Stop size={16} weight="fill" /> : <Microphone size={16} />}
      </button>
      {message && <small className="comment-dictation-error" role="status">{message}{canInstall && (
        <button type="button" className="text-button" disabled={disabled} onClick={() => void start(true)}>
          {t('安装本机语音包')}
        </button>
      )}</small>}
    </>
  );
}
