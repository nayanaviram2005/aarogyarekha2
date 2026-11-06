export type SmsErrorKind = 'not_configured' | 'invalid_number' | 'opted_out' | 'auth' | 'busy' | 'rejected' | 'network';
export class SmsError extends Error { constructor(public readonly kind: SmsErrorKind, message: string) { super(message); this.name = 'SmsError'; } }

export interface SmsSender { name: 'textbee' | 'mock'; configured: boolean; send(to: string, body: string): Promise<{ id: string }> }

export function makeMockSender(): SmsSender & { sent: { to: string; body: string }[] } {
  const sent: { to: string; body: string }[] = [];
  return { name: 'mock', configured: true, sent, async send(to, body) { sent.push({ to, body }); return { id: `MOCK${sent.length}` }; } };
}

export const isStopWord = (body: string | undefined): boolean => /^\s*(stop|stopall|unsubscribe|cancel|end|quit)\s*$/i.test(body ?? '');
