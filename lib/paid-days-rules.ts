// Velite's paid-days rule (companies with business_heads.paid_days_rule = 'velite_table'; Others 1 from Nov 2026). Pure and unit tested.
//
// Paid days = days present + Sundays granted + national holidays granted + paid leave, never more than the days employed.
// Sundays and holidays granted come from the days present, using a table (October 2026: 31 days, 25 working days, 4 Sundays, 2 holidays):
//   22 to 25 present -> 4 Sundays + 2 holidays      17.5 to 21.5 -> 3 + 2      13.5 to 17 -> 2 + 1      10 to 13 -> 1 + 0      8 to 9.5 -> 0 + 0
// The cut-offs are fractions of the month's working days (88%, 70%, 54%, 40%, 32% of 25), rounded to the nearest half day, so they scale to other months.
// Granted per band: Sundays all, one fewer per lower band, none in the lowest; holidays all in the top two bands, one fewer in the third, none below.
// Only Sundays and holidays that fall inside the person's employment count. Joined after the 7th, or left before the end of the month: working days only.
// Paid leave (from attendance and from Salary inputs) is added on top and is not counted as a day present.
//
// A month can instead carry its own table, typed in Salary inputs (the accountant's table: for example November 2026 has 5 Sundays and bands 0 / 7 / 13 / 17 / 19 / 21 days).
// Each row says: from this many days present, this many Sundays and holidays are granted. It applies until the next row starts. null = the automatic table above.

const FRACTIONS = [0.88, 0.7, 0.54, 0.4, 0.32];
const half = (value: number) => Math.round(value * 2) / 2;
const pad = (value: number) => String(value).padStart(2, "0");
const iso = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

export type MonthCalendar = { calendarDays: number; monthStart: string; monthEnd: string; sundays: string[]; holidays: string[]; workingDays: number };
export type Band = { index: number; from: number; sundays: number; holidays: number };
export type TableRow = { from: number; sundays: number; holidays: number };

/** Checks a typed table. Rows are sorted; a row starting at 0 is added when the lowest row starts higher. More days present never grants fewer Sundays or holidays. */
export function normaliseTable(input: unknown): { ok: true; table: TableRow[] } | { ok: false; message: string } {
  if (!Array.isArray(input) || !input.length) return { ok: false, message: "Add at least one row to the table." };
  if (input.length > 12) return { ok: false, message: "A table can have up to 12 rows." };
  const rows: TableRow[] = [];
  for (const item of input) {
    const from = Number((item as TableRow)?.from), sundays = Number((item as TableRow)?.sundays), holidays = Number((item as TableRow)?.holidays);
    if (!Number.isFinite(from) || from < 0 || from > 31 || Math.round(from * 2) !== from * 2) return { ok: false, message: "Days present must be a number from 0 to 31, in whole or half days." };
    if (!Number.isInteger(sundays) || sundays < 0 || sundays > 6) return { ok: false, message: "Sundays granted must be a whole number from 0 to 6." };
    if (!Number.isInteger(holidays) || holidays < 0 || holidays > 6) return { ok: false, message: "Holidays granted must be a whole number from 0 to 6." };
    rows.push({ from, sundays, holidays });
  }
  rows.sort((a, b) => a.from - b.from);
  for (let i = 1; i < rows.length; i++) if (rows[i].from === rows[i - 1].from) return { ok: false, message: `Two rows start at ${rows[i].from} days present. Each row needs its own start.` };
  if (rows[0].from > 0) rows.unshift({ from: 0, sundays: 0, holidays: 0 });
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].sundays < rows[i - 1].sundays) return { ok: false, message: `${rows[i].from} days present grants fewer Sundays than ${rows[i - 1].from} days. More days present should never grant fewer.` };
    if (rows[i].holidays < rows[i - 1].holidays) return { ok: false, message: `${rows[i].from} days present grants fewer holidays than ${rows[i - 1].from} days. More days present should never grant fewer.` };
  }
  return { ok: true, table: rows };
}

/** Where a row ends: just below the next row's start (half days count), or no end for the last row. */
export const rowEnd = (table: TableRow[], index: number): number | null => (index + 1 < table.length ? table[index + 1].from - 0.5 : null);

/** The automatic table written as typed rows, to start editing from. */
export function tableFromBands(calendar: MonthCalendar): TableRow[] {
  const bands = bandsFor(calendar);
  return [{ from: 0, sundays: 0, holidays: 0 }, ...[...bands].reverse().map(band => ({ from: band.from, sundays: band.sundays, holidays: band.holidays }))];
}

/** Sundays, the national holidays that are not Sundays, and the working days of a month (month 1 to 12). */
export function monthCalendar(year: number, month: number, holidayDates: string[] = []): MonthCalendar {
  const calendarDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const sundays: string[] = [];
  for (let day = 1; day <= calendarDays; day++) if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0) sundays.push(iso(year, month, day));
  const prefix = `${year}-${pad(month)}-`;
  const holidays = [...new Set(holidayDates.map(value => String(value).slice(0, 10)))].filter(value => value.startsWith(prefix) && !sundays.includes(value)).sort();
  return { calendarDays, monthStart: iso(year, month, 1), monthEnd: iso(year, month, calendarDays), sundays, holidays, workingDays: calendarDays - sundays.length - holidays.length };
}

/** The five bands for a month: the days present each starts at, and the Sundays and holidays it grants. */
export function bandsFor(calendar: MonthCalendar): Band[] {
  const s = calendar.sundays.length, h = calendar.holidays.length;
  return FRACTIONS.map((fraction, index) => ({
    index,
    from: half(fraction * calendar.workingDays),
    sundays: index === 0 ? s : index <= 3 ? Math.max(0, s - index) : 0,
    holidays: index <= 1 ? h : index === 2 ? Math.max(0, h - 1) : 0,
  }));
}

export type PaidDaysInput = {
  year: number; month: number;
  joinDate: string; lastWorkingDate: string | null;
  presentDays: number;          // present + work from home + on duty + half days at 0.5, inside the person's employment
  paidLeaveMarked: number;      // days marked paid leave in attendance
  paidLeaveInput: number;       // paid leave typed in Salary inputs
  holidays: string[];           // the month's national holidays
  noSalary: boolean;
  table?: TableRow[] | null;    // this month's typed table; null / missing = the automatic table
};
export type PaidDays = {
  employedDays: number; eligible: boolean; reason: string; band: number | null; workingDays: number;
  presentDays: number; sundaysGranted: number; holidaysGranted: number; paidLeave: number; payableDays: number;
};

export function computePaidDays(input: PaidDaysInput): PaidDays {
  const calendar = monthCalendar(input.year, input.month, input.holidays);
  const join = String(input.joinDate).slice(0, 10);
  const last = input.lastWorkingDate ? String(input.lastWorkingDate).slice(0, 10) : null;
  const start = join > calendar.monthStart ? join : calendar.monthStart;
  const end = last && last < calendar.monthEnd ? last : calendar.monthEnd;
  const employedDays = start > end ? 0 : Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
  const present = Math.max(0, input.presentDays);
  const base = { employedDays, workingDays: calendar.workingDays, presentDays: present };

  if (input.noSalary) return { ...base, eligible: false, reason: "No salary", band: null, sundaysGranted: 0, holidaysGranted: 0, paidLeave: 0, payableDays: 0 };

  let eligible = true, reason = "Sundays and holidays by the attendance table";
  if (last && last < calendar.monthEnd) { eligible = false; reason = "Left during the month: working days only"; }
  else if (join >= calendar.monthStart && Number(join.slice(8, 10)) > 7) { eligible = false; reason = "Joined after the 7th: working days only"; }

  let band: { index: number; sundays: number; holidays: number } | null;
  if (input.table && input.table.length) {
    let found = -1;
    input.table.forEach((row, index) => { if (present >= row.from) found = index; });
    band = found >= 0 ? { index: found, sundays: input.table[found].sundays, holidays: input.table[found].holidays } : { index: 0, sundays: input.table[0].sundays, holidays: input.table[0].holidays };
  } else {
    band = bandsFor(calendar).find(item => present >= item.from) || null;
  }
  let sundaysGranted = 0, holidaysGranted = 0;
  if (eligible && band) {
    const sundaysInside = calendar.sundays.filter(day => day >= start && day <= end).length;
    const holidaysInside = calendar.holidays.filter(day => day >= start && day <= end).length;
    sundaysGranted = Math.min(band.sundays, sundaysInside);
    holidaysGranted = Math.min(band.holidays, holidaysInside);
  }
  const room = Math.max(0, employedDays - (present + sundaysGranted + holidaysGranted));
  const paidLeave = Math.min(half(Math.max(0, input.paidLeaveMarked) + Math.max(0, input.paidLeaveInput)), half(room));
  const payableDays = Math.min(employedDays, calendar.calendarDays, present + sundaysGranted + holidaysGranted + paidLeave);
  return { ...base, eligible, reason, band: band ? band.index : null, sundaysGranted, holidaysGranted, paidLeave, payableDays };
}

/** A holiday typed as just the day of the month ("9" or "09") becomes a date in that salary month, or a plain-words problem. */
export function holidayFromDay(input: string, year: number, month: number): { ok: true; date: string } | { ok: false; message: string } {
  const text = String(input ?? "").trim();
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!/^\d{1,2}$/.test(text)) return { ok: false, message: `Type the day of the month as a number from 1 to ${last}, for example 9.` };
  const day = Number(text);
  if (day < 1 || day > last) return { ok: false, message: `This month has ${last} days. Type a day from 1 to ${last}.` };
  return { ok: true, date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
}

