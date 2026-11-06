import { describe, expect, it } from 'vitest';
import { daysFromWeek, describeHours, emptyWeek, weekFromDays, weekProblems } from './schedule';
import { alertLine, newAlertIds, redAlerts, titleWith } from './redAlerts';
import type { QueueEntry } from './types';

describe('working hours editing', () => {
  it('starts empty, with a sensible default for a day that is switched on', () => {
    expect(daysFromWeek(emptyWeek())).toEqual([]); const w = emptyWeek(); w[1] = { ...w[1]!, on: true }; expect(daysFromWeek(w)).toEqual([{ weekday: 1, starts: '09:00', ends: '17:00' }]);
  });
  it('round-trips, listing Monday to Sunday with Sunday last', () => {
    const days = [{ weekday: 0, starts: '10:00', ends: '12:00' }, { weekday: 3, starts: '14:00', ends: '18:30' }, { weekday: 1, starts: '09:00', ends: '13:00' }];
    expect(daysFromWeek(weekFromDays(days)).map(d => d.weekday)).toEqual([1, 3, 0]); expect(daysFromWeek(weekFromDays(days))).toContainEqual({ weekday: 3, starts: '14:00', ends: '18:30' });
  });
  it('ignores days outside 0 to 6 and a second span on the same day', () => {
    expect(daysFromWeek(weekFromDays([{ weekday: 9, starts: '09:00', ends: '10:00' }, { weekday: 2, starts: '09:00', ends: '10:00' }, { weekday: 2, starts: '11:00', ends: '12:00' }]))).toEqual([{ weekday: 2, starts: '09:00', ends: '10:00' }]);
  });
  it('flags an end that is not after the start and times that are not times, only for days that are on', () => {
    const w = emptyWeek(); w[1] = { on: true, starts: '17:00', ends: '09:00' }; w[2] = { on: true, starts: '9', ends: '10:00' }; w[3] = { on: false, starts: '17:00', ends: '09:00' };
    const p = weekProblems(w); expect(p).toHaveLength(2); expect(p[0]).toContain('Monday'); expect(p[1]).toContain('Tuesday'); expect(weekProblems(emptyWeek())).toEqual([]);
  });
  it('describes the hours in a line, or says there are none', () => {
    expect(describeHours([])).toMatch(/No hours set/); expect(describeHours([{ weekday: 0, starts: '10:00', ends: '12:00' }, { weekday: 1, starts: '09:00', ends: '13:00' }])).toBe('Mon 09:00 to 13:00, Sun 10:00 to 12:00');
  });
});

const entry = (id: string, over: Partial<QueueEntry> = {}): QueueEntry => ({ encounterId: id, patient: { id: 'p', public_ref: id, full_name: `P${id}`, sex: 'female', birth_date: null, age_years_reported: 30, preferred_language: 'en' }, scenario: 'walk_in', facilityId: 'f1', chiefComplaint: null, chiefComplaintTranslated: null, assessed: true, urgencyCode: 'red', tier: 1, potentialTier: null, missingCount: 0, winningLabel: null, vulnerable: false, queueStatus: 'waiting', waitingSince: null, assessmentVersion: 1, engineTier: 1, reviewed: true, assignedDoctorId: null, ...over });

describe('red alerts', () => {
  it('alerts for red patients still waiting who are mine or not assigned, in my facilities, signed off or not', () => {
    const list = redAlerts([entry('1'), entry('2', { assignedDoctorId: 'me' }), entry('3', { assignedDoctorId: 'other' }), entry('4', { urgencyCode: 'orange' }), entry('5', { queueStatus: 'in_review' }), entry('6', { facilityId: 'x' }), entry('7', { reviewed: false })], 'me', ['f1']);
    expect(list.map(e => e.encounterId)).toEqual(['1', '2', '7']);
  });
  it('stops alerting once the patient is being seen, and when there is no signed-in user, only unassigned ones count', () => {
    expect(redAlerts([entry('1', { queueStatus: 'in_review' })], 'me', ['f1'])).toEqual([]); expect(redAlerts([entry('1', { assignedDoctorId: 'me' }), entry('2')], undefined, ['f1']).map(e => e.encounterId)).toEqual(['2']);
  });
  it('words each alert by where the patient is', () => {
    expect(alertLine(entry('1', { reviewed: false }))).toBe('P1: red priority, waiting for a nurse to sign off'); expect(alertLine(entry('1', { assignedDoctorId: 'me' }))).toBe('P1: red priority, sent to you');
    expect(alertLine(entry('1'))).toBe('P1: red priority, not assigned to a doctor'); expect(alertLine(entry('1', { releasedAt: '2026-11-05T05:00:00Z' }))).toBe('P1: red priority, returned to the pool');
  });
  it('finds the alerts not seen before, and puts the count in the tab title without stacking it', () => {
    expect(newAlertIds(['a', 'b', 'c'], new Set(['b']))).toEqual(['a', 'c']); expect(titleWith('AarogyaRekha', 2)).toBe('(2 RED) AarogyaRekha'); expect(titleWith('(2 RED) AarogyaRekha', 1)).toBe('(1 RED) AarogyaRekha'); expect(titleWith('(2 RED) AarogyaRekha', 0)).toBe('AarogyaRekha');
  });
});
