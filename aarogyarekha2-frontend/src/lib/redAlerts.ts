import type { QueueEntry } from './types';

export function redAlerts(entries: QueueEntry[], userId: string | undefined, facilityIds: string[]): QueueEntry[] {
  return entries.filter(e =>
    e.urgencyCode === 'red' && e.queueStatus !== 'in_review' && (e.facilityId === undefined || facilityIds.includes(e.facilityId))
    && (!e.assignedDoctorId || e.assignedDoctorId === userId));
}

export function alertLine(e: QueueEntry): string {
  const who = e.patient.full_name;
  if (!e.reviewed) return `${who}: red priority, waiting for a nurse to sign off`;
  if (e.assignedDoctorId) return `${who}: red priority, sent to you`;
  return e.releasedAt ? `${who}: red priority, returned to the pool` : `${who}: red priority, not assigned to a doctor`;
}

export function newAlertIds(current: string[], seen: Set<string>): string[] {
  return current.filter(id => !seen.has(id));
}

export function titleWith(base: string, count: number): string {
  const clean = base.replace(/^\(\d+ RED\) /, '');
  return count > 0 ? `(${count} RED) ${clean}` : clean;
}
