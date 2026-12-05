import { describe, expect, it } from 'vitest';
import { plainId, relink, urnFor, UUID, uuidOf } from '../src/fhir/refs.js';

describe('shared FHIR reference helpers', () => {
  it('makes the same version 5 id from the same parts, and a different one for different parts', () => {
    expect(uuidOf('bundle', 'enc-1')).toBe(uuidOf('bundle', 'enc-1'));
    expect(uuidOf('bundle', 'enc-1')).not.toBe(uuidOf('bundle', 'enc-2'));
    expect(uuidOf('a', 'bc')).not.toBe(uuidOf('ab', 'c'));
    expect(UUID.test(uuidOf('bundle', 'enc-1'))).toBe(true);
  });

  it('keeps a real UUID as it is and turns any other id into a urn', () => {
    const real = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
    expect(urnFor(real)).toBe(`urn:uuid:${real.toLowerCase()}`);
    expect(urnFor('referral-1')).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
  });

  it('reads the id out of a plain, typed or urn reference', () => {
    expect(plainId('Patient/p1')).toBe('p1');
    expect(plainId('urn:uuid:abc')).toBe('abc');
    expect(plainId(undefined)).toBe('');
  });

  it('rewrites only reference fields, at any depth, and leaves the rest alone', () => {
    const out = relink({ subject: { reference: 'Patient/p1' }, note: [{ text: 'Patient/p1' }], other: { reference: 'Unknown/x' } }, ref => (ref === 'Patient/p1' ? 'urn:uuid:1' : undefined));
    expect(out).toEqual({ subject: { reference: 'urn:uuid:1' }, note: [{ text: 'Patient/p1' }], other: { reference: 'Unknown/x' } });
  });
});
