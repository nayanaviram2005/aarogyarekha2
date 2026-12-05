import { describe, expect, it } from 'vitest';
import { createDemoApi } from './demoApi';

describe('outbreak watch in demo mode', () => {
  it('moves the sample dates to the last few days so the page always looks current', async () => {
    const data = await createDemoApi({ rulesApproved: true }).outbreakSignals(7);
    const newest = Math.max(...data.alerts.map(a => Date.parse(a.lastSeen)));
    expect(Date.now() - newest).toBeLessThan(3 * 24 * 3600 * 1000);
    expect(data.alerts[0]!.byDay.at(-1)!.date).toBe(new Date().toISOString().slice(0, 10));
  });
  it('runs the sample test with every expected result matched', async () => {
    const run = await createDemoApi({ rulesApproved: true }).outbreakTest();
    expect(run.passed).toBe(true); expect(run.cases).toHaveLength(50);
  });
});
