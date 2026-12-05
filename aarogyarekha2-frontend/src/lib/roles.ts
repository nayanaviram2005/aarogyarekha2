import type { DoctorLoad, Me } from './types';

export const DOCTOR_ROLES = ['doctor', 'medical_officer'];
export const isDoctorRole = (role: string) => DOCTOR_ROLES.includes(role);

export const doctorFacilityIds = (me: Me | null): string[] => [...new Set((me?.memberships ?? []).filter(m => isDoctorRole(m.role)).map(m => m.facilityId))];
export const isDoctor = (me: Me | null) => doctorFacilityIds(me).length > 0;
export const isDoctorAt = (me: Me | null, facilityId: string) => !!me?.memberships.some(m => m.facilityId === facilityId && isDoctorRole(m.role));
export const isNurseAt = (me: Me | null, facilityId: string) => !!me?.memberships.some(m => m.facilityId === facilityId && m.role === 'nurse');
export const nurseFacilityIds = (me: Me | null): string[] => [...new Set((me?.memberships ?? []).filter(m => m.role === 'nurse').map(m => m.facilityId))];

const WEIGHT = { red: 8, orange: 4, yellow: 2, green: 1 } as const;

export const loadScore = (d: DoctorLoad): number => d.open.red * WEIGHT.red + d.open.orange * WEIGHT.orange + d.open.yellow * WEIGHT.yellow + d.open.green * WEIGHT.green;

export function suggestDoctor(doctors: DoctorLoad[]): DoctorLoad | null {
  const ready = doctors.filter(d => d.onDuty);
  if (ready.length === 0) return null;
  return [...ready].sort((a, b) => loadScore(a) - loadScore(b) || a.open.total - b.open.total || (a.name ?? '').localeCompare(b.name ?? ''))[0]!;
}

export function suggestionReason(doctors: DoctorLoad[], suggested: DoctorLoad | null): string | null {
  if (!suggested) return null;
  const others = doctors.filter(d => d.onDuty && d.userId !== suggested.userId).sort((a, b) => loadScore(a) - loadScore(b) || a.open.total - b.open.total);
  const name = suggested.name ?? 'This doctor';
  if (others.length === 0) return `${name} is the only doctor on duty.`;
  const next = others[0]!;
  if (loadScore(next) === loadScore(suggested)) return `${name} and ${next.name ?? 'another doctor'} have the same load. ${name} was picked by name order.`;
  return `${name} has the lightest load (${suggested.open.total === 0 ? 'no one waiting' : loadWords(suggested)}). Next lightest is ${next.name ?? 'another doctor'} (${loadWords(next)}).`;
}

export function loadWords(d: DoctorLoad): string {
  if (d.open.total === 0) return 'No one waiting';
  const parts = ([['Immediate', d.open.red], ['Very urgent', d.open.orange], ['Urgent', d.open.yellow], ['Routine', d.open.green]] as const).filter(([, n]) => n > 0).map(([word, n]) => `${n} ${word}`);
  return `${d.open.total} waiting: ${parts.join(', ')}`;
}
