import type { ScheduleDay } from './types';

export const WEEK = [
  { weekday: 1, label: 'Monday' }, { weekday: 2, label: 'Tuesday' }, { weekday: 3, label: 'Wednesday' }, { weekday: 4, label: 'Thursday' },
  { weekday: 5, label: 'Friday' }, { weekday: 6, label: 'Saturday' }, { weekday: 0, label: 'Sunday' },
] as const;

export interface DayEdit { on: boolean; starts: string; ends: string }
export type WeekEdit = Record<number, DayEdit>;

export const DEFAULT_HOURS = { starts: '09:00', ends: '17:00' };

export const emptyWeek = (): WeekEdit => Object.fromEntries(WEEK.map(d => [d.weekday, { on: false, ...DEFAULT_HOURS }])) as WeekEdit;

export function weekFromDays(days: ScheduleDay[]): WeekEdit {
  const week = emptyWeek();
  for (const d of days) if (d.weekday >= 0 && d.weekday <= 6 && !week[d.weekday]!.on) week[d.weekday] = { on: true, starts: d.starts, ends: d.ends };
  return week;
}

export function daysFromWeek(week: WeekEdit): ScheduleDay[] {
  return WEEK.filter(d => week[d.weekday]?.on).map(d => ({ weekday: d.weekday, starts: week[d.weekday]!.starts, ends: week[d.weekday]!.ends }));
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function weekProblems(week: WeekEdit): string[] {
  const out: string[] = [];
  for (const d of WEEK) {
    const e = week[d.weekday]; if (!e?.on) continue;
    if (!TIME.test(e.starts) || !TIME.test(e.ends)) out.push(`${d.label}: enter the start and end as times.`);
    else if (e.ends <= e.starts) out.push(`${d.label}: the end must be after the start, on the same day.`);
  }
  return out;
}

export function describeHours(days: ScheduleDay[]): string {
  if (days.length === 0) return 'No hours set. You are available whenever the On duty switch is on.';
  return WEEK.filter(d => days.some(x => x.weekday === d.weekday)).map(d => { const x = days.find(y => y.weekday === d.weekday)!; return `${d.label.slice(0, 3)} ${x.starts} to ${x.ends}`; }).join(', ');
}
