import { ApiError } from './api';
import { speak, stopSpeaking, type SpeakLang, type SpeakResult } from './speech';
import type { Api } from './types';

const cache = new Map<string, Blob>();
let off = false;
let turn = 0;
let current: HTMLAudioElement | null = null;

export function resetSpokenQuestions(): void { cache.clear(); off = false; turn = 0; current = null; }

export function stopSpoken(): void {
  turn++;
  if (current) { current.pause(); current = null; }
  stopSpeaking();
}

function play(blob: Blob, maxMs: number): Promise<boolean> {
  return new Promise(resolve => {
    if (typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') { resolve(false); return; }
    const url = URL.createObjectURL(blob);
    const a = new Audio(url); current = a;
    const end = (ok: boolean) => { window.clearTimeout(t); URL.revokeObjectURL(url); if (current === a) current = null; resolve(ok); };
    const t = window.setTimeout(() => end(true), maxMs);
    a.onended = () => end(true); a.onpause = () => end(true); a.onerror = () => end(false);
    a.play().catch(() => end(false));
  });
}

export async function speakQuestion(api: Pick<Api, 'speak'>, text: string, lang: SpeakLang, maxMs = 20_000): Promise<SpeakResult> {
  stopSpeaking();
  if (current) { current.pause(); current = null; }
  const mine = ++turn;
  if (!off) {
    const key = `${lang}|${text}`;
    try {
      let blob = cache.get(key);
      if (!blob) { blob = await api.speak(text, lang); cache.set(key, blob); }
      if (mine !== turn) return 'spoken';
      if (await play(blob, maxMs)) return 'spoken';
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) off = true;
    }
    if (mine !== turn) return 'spoken';
  }
  return speak(text, lang, maxMs);
}
