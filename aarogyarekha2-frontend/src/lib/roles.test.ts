import { describe, expect, it } from 'vitest';
import { doctorFacilityIds, isDoctor, isDoctorAt, isNurseAt, loadScore, loadWords, nurseFacilityIds, suggestDoctor } from './roles';
import type { DoctorLoad, Me } from './types';

const me = (...roles: [string, string][]): Me => ({ userId: 'u', displayName: null, memberships: roles.map(([facilityId, role]) => ({ facilityId, facilityName: facilityId, facilityType: 'phc', role })) });
const doc = (name: string, over: Partial<DoctorLoad['open']> = {}, onDuty = true): DoctorLoad => {
  const open = { red: 0, orange: 0, yellow: 0, green: 0, ...over }; return { userId: name, name, role: 'doctor', onDuty, open: { ...open, total: open.red + open.orange + open.yellow + open.green } };
};

describe('roles', () => {
  it('knows doctors, medical officers and nurses per facility', () => {
    const m = me(['f1', 'doctor'], ['f2', 'medical_officer'], ['f3', 'nurse'], ['f4', 'health_worker']);
    expect(isDoctor(m)).toBe(true); expect(doctorFacilityIds(m)).toEqual(['f1', 'f2']); expect(isDoctorAt(m, 'f2')).toBe(true); expect(isDoctorAt(m, 'f3')).toBe(false);
    expect(isNurseAt(m, 'f3')).toBe(true); expect(isNurseAt(m, 'f1')).toBe(false); expect(nurseFacilityIds(m)).toEqual(['f3']);
    expect(isDoctor(me(['f', 'nurse']))).toBe(false); expect(isDoctor(null)).toBe(false);
  });
});

describe('choosing a doctor', () => {
  it('weighs urgent patients more than a count of heads', () => {
    const busy = doc('Busy', { red: 1 }); const calm = doc('Calm', { green: 4 });
    expect(loadScore(busy)).toBe(8); expect(loadScore(calm)).toBe(4); expect(suggestDoctor([busy, calm])?.name).toBe('Calm');
  });
  it('prefers fewer patients on a tie, then the name, and skips off-duty doctors', () => {
    expect(suggestDoctor([doc('B', { orange: 1 }), doc('A', { yellow: 2 }), doc('C', { yellow: 1, green: 2 })])?.name).toBe('B');
    expect(suggestDoctor([doc('Zed'), doc('Amy')])?.name).toBe('Amy');
    expect(suggestDoctor([doc('Off', {}, false), doc('On', { red: 3 })])?.name).toBe('On');
  });
  it('suggests no one when nobody is on duty or there are no doctors', () => {
    expect(suggestDoctor([doc('Off', {}, false)])).toBeNull(); expect(suggestDoctor([])).toBeNull();
  });
  it('describes the load in words', () => {
    expect(loadWords(doc('A'))).toBe('No one waiting'); expect(loadWords(doc('A', { red: 1, green: 2 }))).toBe('3 waiting: 1 Immediate, 2 Routine');
  });
});
