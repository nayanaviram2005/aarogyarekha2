import { createHash } from 'node:crypto';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const uuidOf = (...parts: string[]): string => {
  const h = createHash('sha1').update(parts.join('\u0000')).digest();
  h[6] = (h[6]! & 0x0f) | 0x50; h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
};

export const plainId = (reference?: string): string => reference?.replace(/^urn:uuid:/, '').split('/').pop() ?? '';

export const urnFor = (id: string): string => `urn:uuid:${UUID.test(id) ? id.toLowerCase() : uuidOf(id)}`;

export function relink<T>(node: T, resolve: (reference: string) => string | undefined): T {
  if (Array.isArray(node)) return node.map(n => relink(n, resolve)) as unknown as T;
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = k === 'reference' && typeof v === 'string' ? (resolve(v) ?? v) : relink(v, resolve);
    return out as T;
  }
  return node;
}
