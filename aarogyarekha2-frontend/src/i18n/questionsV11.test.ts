/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { questionIn } from './questions';

const FILE = join(process.cwd(), '..', 'aarogyarekha2-backend', 'src', 'triage', 'ruleset.v11.rules.ts');
const QUOTED = '"(?:[^"\\\\]|\\\\.)*"';
const LINE = new RegExp(`sign: "([a-z0-9_]+)".*?question: (${QUOTED})`, 'g');
const rows = [...readFileSync(FILE, 'utf8').matchAll(LINE)].map(m => ({ sign: m[1]!, question: JSON.parse(m[2]!) as string }));

describe('rule set 1.1.0 questions in Hindi and Odia', () => {
  it('reads all 41 new questions from the rule file', () => { expect(rows).toHaveLength(41); });
  it('has Hindi in Devanagari and Odia in Odia script for every one', () => {
    for (const r of rows) { expect(questionIn(`sign.${r.sign}`, 'hi'), r.sign).toMatch(/[ऀ-ॿ]/); expect(questionIn(`sign.${r.sign}`, 'or'), r.sign).toMatch(/[଀-୿]/); }
  });
  it('keeps every number from the English question', () => {
    for (const r of rows) for (const n of r.question.match(/\d+/g) ?? []) for (const l of ['hi', 'or'] as const) expect(questionIn(`sign.${r.sign}`, l), `${r.sign} ${l} ${n}`).toContain(n);
  });
  it('never repeats the English text as the translation', () => {
    for (const r of rows) for (const l of ['hi', 'or'] as const) expect(questionIn(`sign.${r.sign}`, l), r.sign).not.toBe(r.question);
  });
});
