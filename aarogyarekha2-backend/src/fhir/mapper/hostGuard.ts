import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const QUAD = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function isOwnAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (a === '::' || a === '::1' || a === '0.0.0.0' || /^fe[89ab][0-9a-f]:/.test(a) || /^f[cd][0-9a-f]{2}:/.test(a)) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a); if (mapped) return isOwnAddress(mapped[1]!);
  if (QUAD.test(a)) { const [x, y] = a.split('.').map(Number) as [number, number]; return x === 127 || x === 0 || (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127); }
  return false;
}

export async function refusedHost(host: string): Promise<string | null> {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  const own = 'That address is this server itself. Use the address of the hospital database.';
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h === 'metadata' || h === 'metadata.google.internal') return own;
  if (isOwnAddress(h)) return own;
  if (isIP(h) === 0 && /^(0x[0-9a-f.x]+|[0-9.]+)$/i.test(h)) return 'Write the address in the usual four-number form, for example 10.0.0.5.';
  if (isIP(h) === 0) {
    try {
      const found = await lookup(h, { all: true });
      if (found.some(f => isOwnAddress(f.address))) return own;
    } catch { return null; }
  }
  return null;
}
