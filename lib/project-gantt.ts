import { buildCalendarEvents, calendarBounds, isCalendarDate, type CalendarEvent } from './project-calendar';
import type { Reference } from './types';

export type GanttScale = 'week' | 'month';
type Range = { start: string; end: string };
type Tick = { first: string; left: number; width: number };
const dayMs = 86400000;
const numberOfDay = (date: string) => Date.parse(date + 'T00:00:00Z') / dayMs;

export function ganttEvents(projects: readonly Reference[]) {
  // The calendar is authoritative for linked competition events and their closing times.
  return buildCalendarEvents(projects).filter(row => row.status !== 'cancelled').sort((a, b) =>
    a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
}

export function timeline(rows: readonly Range[], scale: GanttScale, maxTicks = 104) {
  if (!rows.length) return null;
  let start = rows[0].start;
  let end = rows[0].end;
  for (const row of rows) {
    if (!isCalendarDate(row.start) || !isCalendarDate(row.end) || row.start > row.end) return null;
    if (row.start < start) start = row.start;
    if (row.end > end) end = row.end;
  }
  const startBound = calendarBounds(scale, start)[0];
  const endBound = calendarBounds(scale, end)[1];
  const first = numberOfDay(startBound);
  const days = numberOfDay(endBound) - first + 1;
  const monthNo = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const count = scale === 'week' ? Math.ceil(days / 7) : monthNo(endBound) - monthNo(startBound) + 1;
  // Group ticks rather than rendering thousands of cells for long-running portfolios.
  const stride = Math.max(1, Math.ceil(count / Math.max(1, maxTicks)));
  const ticks: Tick[] = [];
  const left = (day: string) => (numberOfDay(day) - first) * 100 / days;
  const span = (row: Range) => ({
    left: left(row.start),
    width: (numberOfDay(row.end) - numberOfDay(row.start) + 1) * 100 / days,
  });
  for (let i = 0; i < count; i += stride) {
    const date = new Date(first * dayMs);
    if (scale === 'week') date.setUTCDate(date.getUTCDate() + 7 * i);
    else date.setUTCMonth(date.getUTCMonth() + i);
    const day = date.toISOString().slice(0, 10);
    const offset = left(day);
    if (ticks.length) ticks[ticks.length - 1].width = offset - ticks[ticks.length - 1].left;
    ticks.push({ first: day, left: offset, width: 100 - offset });
  }
  return { start, end, startBound, endBound, ticks, stride, span };
}

export function closingTime(row: CalendarEvent) {
  return row.endTime && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.endTime) ? row.endTime : '';
}

export function approvalKey(row: CalendarEvent) {
  // A changed name or date invalidates a previously checked row.
  return JSON.stringify([row.projectId, row.id, row.title, row.start, row.end, closingTime(row)]);
}

export function publication(events: readonly CalendarEvent[], projectId: string, approved: ReadonlyMap<string, string>) {
  return events.flatMap(row => {
    if (row.projectId !== projectId || row.status === 'cancelled') return [];
    const name = approved.get(approvalKey(row))?.trim();
    // No project, task, review, status, or identity fields leave the internal view.
    return name ? [{ name, start: row.start, end: row.end, time: closingTime(row) }] : [];
  });
}
