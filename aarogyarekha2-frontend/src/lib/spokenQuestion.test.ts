import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';

const h = vi.hoisted(() => ({ speak: vi.fn(), stop: vi.fn() }));
vi.mock('./speech', () => ({ speak: h.speak, stopSpeaking: h.stop }));
import { resetSpokenQuestions, speakQuestion, stopSpoken } from './spokenQuestion';

class FakeAudio {
  static made: FakeAudio[] = []; static endsAt: 'ended' | 'error' | 'never' = 'ended';
  onended: (() => void) | null = null; onpause: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(public src: string) { FakeAudio.made.push(this); }
  play() { if (FakeAudio.endsAt === 'ended') queueMicrotask(() => this.onended?.()); else if (FakeAudio.endsAt === 'error') return Promise.reject(new Error('blocked')); return Promise.resolve(); }
  pause() { this.onpause?.(); }
}
const blob = () => new Blob(['RIFF....WAVE'], { type: 'audio/wav' });

beforeEach(() => {
  resetSpokenQuestions(); FakeAudio.made = []; FakeAudio.endsAt = 'ended';
  h.speak.mockReset().mockResolvedValue('spoken'); h.stop.mockReset();
  vi.stubGlobal('Audio', FakeAudio);
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('speaking a question with the outside voice', () => {
  it('plays the audio from the server and does not use the browser voice', async () => {
    const api = { speak: vi.fn().mockResolvedValue(blob()) };
    expect(await speakQuestion(api, 'Is there chest pain?', 'hi')).toBe('spoken');
    expect(api.speak).toHaveBeenCalledWith('Is there chest pain?', 'hi'); expect(FakeAudio.made).toHaveLength(1); expect(h.speak).not.toHaveBeenCalled();
  });

  it('asks the server once for the same question and language, then reuses the audio', async () => {
    const api = { speak: vi.fn().mockResolvedValue(blob()) };
    await speakQuestion(api, 'Is there chest pain?', 'en'); await speakQuestion(api, 'Is there chest pain?', 'en');
    expect(api.speak).toHaveBeenCalledTimes(1); expect(FakeAudio.made).toHaveLength(2);
    await speakQuestion(api, 'Is there chest pain?', 'or'); expect(api.speak).toHaveBeenCalledTimes(2);
  });

  it('falls back to the browser voice when the service is not set up, and stops asking the server', async () => {
    const api = { speak: vi.fn().mockRejectedValue(new ApiError(503, 'Spoken questions are not set up.')) };
    await speakQuestion(api, 'a', 'en'); await speakQuestion(api, 'b', 'en');
    expect(api.speak).toHaveBeenCalledTimes(1); expect(h.speak).toHaveBeenCalledTimes(2); expect(h.speak).toHaveBeenLastCalledWith('b', 'en', 20_000);
  });

  it('falls back for one question after a temporary failure but tries the server again next time', async () => {
    const api = { speak: vi.fn().mockRejectedValueOnce(new ApiError(502, 'down')).mockResolvedValue(blob()) };
    await speakQuestion(api, 'a', 'en'); expect(h.speak).toHaveBeenCalledTimes(1);
    await speakQuestion(api, 'b', 'en'); expect(api.speak).toHaveBeenCalledTimes(2); expect(h.speak).toHaveBeenCalledTimes(1);
  });

  it('falls back when the browser refuses to play the audio', async () => {
    FakeAudio.endsAt = 'error';
    const api = { speak: vi.fn().mockResolvedValue(blob()) };
    await speakQuestion(api, 'a', 'en'); expect(h.speak).toHaveBeenCalledTimes(1);
  });

  it('does not play a question that was replaced while its audio was loading', async () => {
    let release: (b: Blob) => void = () => {};
    const api = { speak: vi.fn().mockImplementationOnce(() => new Promise<Blob>(r => { release = r; })).mockResolvedValue(blob()) };
    const first = speakQuestion(api, 'first', 'en');
    const second = speakQuestion(api, 'second', 'en');
    release(blob()); await first; await second;
    expect(FakeAudio.made).toHaveLength(1); expect(h.speak).not.toHaveBeenCalled();
  });

  it('stopSpoken cancels the browser voice and anything loading', async () => {
    let release: (b: Blob) => void = () => {};
    const api = { speak: vi.fn().mockImplementation(() => new Promise<Blob>(r => { release = r; })) };
    const p = speakQuestion(api, 'a', 'en'); stopSpoken(); release(blob()); await p;
    expect(h.stop).toHaveBeenCalled(); expect(FakeAudio.made).toHaveLength(0);
  });
});
