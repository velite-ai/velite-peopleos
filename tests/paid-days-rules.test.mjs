import test from "node:test";
import assert from "node:assert/strict";
import { holidayFromDay, bandsFor, computePaidDays, monthCalendar, normaliseTable, rowEnd, tableFromBands } from "../lib/paid-days-rules.ts";

const OCT = ["2026-10-02", "2026-10-20"];
const base = { year: 2026, month: 10, joinDate: "2025-01-01", lastWorkingDate: null, presentDays: 0, paidLeaveMarked: 0, paidLeaveInput: 0, holidays: OCT, noSalary: false };
const days = overrides => computePaidDays({ ...base, ...overrides });

test("October 2026: 31 days, 4 Sundays, 2 holidays, 25 working days", () => {
  const c = monthCalendar(2026, 10, OCT);
  assert.equal(c.calendarDays, 31); assert.deepEqual(c.sundays, ["2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25"]);
  assert.equal(c.holidays.length, 2); assert.equal(c.workingDays, 25);
});

test("the October table", () => {
  const bands = bandsFor(monthCalendar(2026, 10, OCT));
  assert.deepEqual(bands.map(b => [b.from, b.sundays, b.holidays]), [[22, 4, 2], [17.5, 3, 2], [13.5, 2, 1], [10, 1, 0], [8, 0, 0]]);
});

test("full-month staff by band (Amardeep 22 -> 28, Gurdeep 17 -> 20, Giraj 24 -> 30)", () => {
  assert.equal(days({ presentDays: 22 }).payableDays, 28);
  assert.equal(days({ presentDays: 17 }).payableDays, 20);
  assert.equal(days({ presentDays: 24 }).payableDays, 30);
  assert.equal(days({ presentDays: 25 }).payableDays, 31);
  assert.equal(days({ presentDays: 21.5 }).payableDays, 26.5);
  assert.equal(days({ presentDays: 13 }).payableDays, 14);
  assert.equal(days({ presentDays: 9.5 }).payableDays, 9.5);
  assert.equal(days({ presentDays: 5 }).payableDays, 5);
});

test("paid leave is added on top and not counted as present (Ritika: 24 present + 4 + 2 + 1 leave = 31)", () => {
  assert.equal(days({ presentDays: 24, paidLeaveInput: 1 }).payableDays, 31);
  assert.equal(days({ presentDays: 24, paidLeaveMarked: 1 }).payableDays, 31);
});

test("paid leave can never push a person over the days employed", () => {
  assert.equal(days({ presentDays: 25, paidLeaveInput: 4 }).payableDays, 31);
  assert.equal(days({ presentDays: 25, paidLeaveInput: 4 }).paidLeave, 0);
});

test("left during the month: working days only (Nirmala 20, Harpreet 14, Sahil 19)", () => {
  assert.equal(days({ presentDays: 20, lastWorkingDate: "2026-10-27" }).payableDays, 20);
  assert.equal(days({ presentDays: 14, lastWorkingDate: "2026-10-17" }).payableDays, 14);
  assert.equal(days({ presentDays: 19, lastWorkingDate: "2026-10-26" }).payableDays, 19);
  assert.equal(days({ presentDays: 20, lastWorkingDate: "2026-10-27" }).eligible, false);
});

test("a last working day on the 31st is a full month", () => {
  const r = days({ presentDays: 24, lastWorkingDate: "2026-10-31" });
  assert.equal(r.eligible, true); assert.equal(r.payableDays, 30);
});

test("joined after the 7th: working days only (Ramandeep joined 12 Oct: 15 present + 2 leave = 17)", () => {
  const r = days({ presentDays: 15, joinDate: "2026-10-12", paidLeaveInput: 2 });
  assert.equal(r.eligible, false); assert.equal(r.payableDays, 17); assert.equal(r.employedDays, 20);
  assert.equal(days({ presentDays: 14, joinDate: "2026-10-10" }).payableDays, 14);
  assert.equal(days({ presentDays: 8, joinDate: "2026-10-22" }).payableDays, 8);
});

test("joined on the 7th counts as the first week; holidays before joining do not count (Tamanna: 19 + 3 + 1 = 23)", () => {
  const r = days({ presentDays: 19, joinDate: "2026-10-07" });
  assert.equal(r.eligible, true); assert.equal(r.sundaysGranted, 3); assert.equal(r.holidaysGranted, 1); assert.equal(r.payableDays, 23);
  assert.equal(days({ presentDays: 19, joinDate: "2026-10-08" }).eligible, false);
});

test("no salary pays nothing", () => {
  const r = days({ presentDays: 25, noSalary: true });
  assert.equal(r.payableDays, 0); assert.equal(r.sundaysGranted, 0);
});

test("a person who joined before the month is eligible", () => {
  assert.equal(days({ presentDays: 22, joinDate: "2026-09-21" }).eligible, true);
});

test("the table scales to another month: November 2026 has 5 Sundays and (say) 1 holiday", () => {
  const c = monthCalendar(2026, 11, ["2026-11-09"]);
  assert.equal(c.calendarDays, 30); assert.equal(c.sundays.length, 5); assert.equal(c.workingDays, 24);
  const bands = bandsFor(c);
  assert.deepEqual(bands.map(b => b.from), [21, 17, 13, 9.5, 7.5]);
  assert.deepEqual(bands.map(b => [b.sundays, b.holidays]), [[5, 1], [4, 1], [3, 0], [2, 0], [0, 0]]);
  const r = computePaidDays({ ...base, year: 2026, month: 11, holidays: ["2026-11-09"], presentDays: 21 });
  assert.equal(r.payableDays, 27);
});

test("a holiday that falls on a Sunday is counted once, as a Sunday", () => {
  const c = monthCalendar(2026, 10, ["2026-10-04", "2026-10-20"]);
  assert.equal(c.holidays.length, 1); assert.equal(c.workingDays, 26);
});

// ---- A table typed for the month (November 2026: 30 days, 5 Sundays, 2 holidays) ----
const NOV = ["2026-11-10", "2026-11-24"];
const nov = { year: 2026, month: 11, joinDate: "2025-01-01", lastWorkingDate: null, presentDays: 0, paidLeaveMarked: 0, paidLeaveInput: 0, holidays: NOV, noSalary: false };
const NOV_TABLE = [{ from: 0, sundays: 0, holidays: 0 }, { from: 7, sundays: 1, holidays: 0 }, { from: 13, sundays: 2, holidays: 1 }, { from: 17, sundays: 3, holidays: 1 }, { from: 19, sundays: 4, holidays: 2 }, { from: 21, sundays: 5, holidays: 2 }];
const novDays = overrides => computePaidDays({ ...nov, table: NOV_TABLE, ...overrides });

test("November 2026 has 5 Sundays and 23 working days with two holidays", () => {
  const c = monthCalendar(2026, 11, NOV);
  assert.equal(c.calendarDays, 30); assert.deepEqual(c.sundays, ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29"]);
  assert.equal(c.workingDays, 23);
});

test("a typed table grants Sundays by the row the days present fall in (half days included)", () => {
  const sundays = present => novDays({ presentDays: present }).sundaysGranted;
  assert.deepEqual([0, 3, 6, 6.5].map(sundays), [0, 0, 0, 0]);
  assert.deepEqual([7, 10, 12, 12.5].map(sundays), [1, 1, 1, 1]);
  assert.deepEqual([13, 16, 16.5].map(sundays), [2, 2, 2]);
  assert.deepEqual([17, 18, 18.5].map(sundays), [3, 3, 3]);
  assert.deepEqual([19, 20, 20.5].map(sundays), [4, 4, 4]);
  assert.deepEqual([21, 22, 23].map(sundays), [5, 5, 5]);
});

test("a typed table grants holidays too, and the payable days add up", () => {
  const full = novDays({ presentDays: 22 }); assert.equal(full.holidaysGranted, 2); assert.equal(full.payableDays, 29);
  assert.equal(novDays({ presentDays: 23 }).payableDays, 30);
  const mid = novDays({ presentDays: 14 }); assert.equal(mid.sundaysGranted, 2); assert.equal(mid.holidaysGranted, 1); assert.equal(mid.payableDays, 17);
  assert.equal(novDays({ presentDays: 5 }).payableDays, 5);
});

test("a typed table is still limited by the person's employment and the joining / leaving rules", () => {
  const joined5th = novDays({ joinDate: "2026-11-05", presentDays: 22 });   // Sundays after the 5th: 8, 15, 22, 29
  assert.equal(joined5th.sundaysGranted, 4); assert.equal(joined5th.holidaysGranted, 2);
  const joined9th = novDays({ joinDate: "2026-11-09", presentDays: 20 });
  assert.equal(joined9th.eligible, false); assert.equal(joined9th.sundaysGranted, 0); assert.equal(joined9th.payableDays, 20);
  const left = novDays({ lastWorkingDate: "2026-11-20", presentDays: 15 });
  assert.equal(left.eligible, false); assert.equal(left.payableDays, 15);
  assert.equal(novDays({ presentDays: 22, noSalary: true }).payableDays, 0);
});

test("without a typed table the automatic table is used, as before", () => {
  assert.deepEqual(days({ presentDays: 22 }), computePaidDays({ ...base, presentDays: 22, table: null }));
  assert.equal(computePaidDays({ ...base, presentDays: 22, table: [] }).payableDays, 28);
});

test("a typed table is checked and tidied", () => {
  const ok = normaliseTable([{ from: 13, sundays: 2, holidays: 1 }, { from: 7, sundays: 1, holidays: 0 }]);
  assert.equal(ok.ok, true); assert.deepEqual(ok.table, [{ from: 0, sundays: 0, holidays: 0 }, { from: 7, sundays: 1, holidays: 0 }, { from: 13, sundays: 2, holidays: 1 }]);
  assert.equal(normaliseTable([{ from: 0, sundays: 0, holidays: 0 }, { from: 7.5, sundays: 1, holidays: 0 }]).ok, true);
  assert.match(normaliseTable([]).message, /at least one/i);
  assert.match(normaliseTable([{ from: 7, sundays: 1, holidays: 0 }, { from: 7, sundays: 2, holidays: 0 }]).message, /own start/);
  assert.match(normaliseTable([{ from: 0, sundays: 2, holidays: 0 }, { from: 7, sundays: 1, holidays: 0 }]).message, /fewer Sundays/);
  assert.match(normaliseTable([{ from: 0, sundays: 0, holidays: 2 }, { from: 7, sundays: 0, holidays: 1 }]).message, /fewer holidays/);
  assert.match(normaliseTable([{ from: -1, sundays: 0, holidays: 0 }]).message, /0 to 31/);
  assert.match(normaliseTable([{ from: 7.25, sundays: 0, holidays: 0 }]).message, /0 to 31/);
  assert.match(normaliseTable([{ from: 7, sundays: 1.5, holidays: 0 }]).message, /Sundays/);
  assert.match(normaliseTable([{ from: 7, sundays: 1, holidays: 9 }]).message, /Holidays/);
  assert.match(normaliseTable(Array.from({ length: 13 }, (_, i) => ({ from: i, sundays: 0, holidays: 0 }))).message, /12 rows/);
});

test("each row ends just below the next one starts; the automatic table can be copied as rows", () => {
  assert.deepEqual(NOV_TABLE.map((_, index) => rowEnd(NOV_TABLE, index)), [6.5, 12.5, 16.5, 18.5, 20.5, null]);
  const rows = tableFromBands(monthCalendar(2026, 10, OCT));
  assert.deepEqual(rows.map(r => [r.from, r.sundays, r.holidays]), [[0, 0, 0], [8, 0, 0], [10, 1, 0], [13.5, 2, 1], [17.5, 3, 2], [22, 4, 2]]);
  assert.equal(normaliseTable(rows).ok, true);
  assert.equal(computePaidDays({ ...base, presentDays: 22, table: rows }).payableDays, days({ presentDays: 22 }).payableDays);
});

test("a holiday typed as the day of the month becomes a date in that month", () => {
  assert.deepEqual(holidayFromDay("9", 2026, 11), { ok: true, date: "2026-11-09" });
  assert.deepEqual(holidayFromDay(" 24 ", 2026, 11), { ok: true, date: "2026-11-24" });
  assert.equal(holidayFromDay("31", 2026, 11).ok, false);
  assert.equal(holidayFromDay("29", 2027, 2).ok, false);
  assert.equal(holidayFromDay("29", 2028, 2).ok, true);
  assert.equal(holidayFromDay("0", 2026, 11).ok, false);
  assert.equal(holidayFromDay("", 2026, 11).ok, false);
  assert.equal(holidayFromDay("9 Nov", 2026, 11).ok, false);
});
