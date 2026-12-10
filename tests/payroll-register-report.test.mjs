import test from "node:test";
import assert from "node:assert/strict";
import { bandLabels, remarkFor, dayBreakup, monthFacts, monthTitle, payBreakup, registerBlocks, registerCsv, registerFileName, registerTotals } from "../lib/payroll-register-report.ts";

// A person on the paid-days table: 21 days present in a 30-day month with 5 Sundays and 2 holidays granted, 1 day cut, overtime and an advance.
const tableRow = {
  employee_code: "002", employee_name: "BHAI SINGH", position: "Worker", calendar_days: 30, payable_days: 27, gross_earnings: 9400, deductions: 1000, net_pay: 8400,
  calculation_trace: {
    context: { MONTHLY_BASIC: 8000, MONTHLY_ALLOWANCES: 1000, OVERTIME_HOURS: 2, PF_EMPLOYEE: 0, ADVANCE_ADJUSTED: 1000 },
    lines: [{ code: "EARNED_BASIC", amount: 7200 }, { code: "EARNED_ALLOWANCES", amount: 900 }, { code: "OVERTIME_PAY", amount: 1300 }, { code: "ADVANCE_RECOVERY", amount: 1000 }],
    provenance: { paidDays: { presentDays: 20, sundaysGranted: 5, holidaysGranted: 2, paidLeave: 1 }, salaryInputs: { extraUnpaidApplied: 1 } },
  },
};
// A person at a company paid as marked (no table): 24 days marked present, weekly offs and holidays paid as marked.
const markedRow = { employee_code: "001", employee_name: "Amit Kumar", position: "=cmd()", calendar_days: 30, payable_days: 28, gross_earnings: 8000.4, deductions: 0, net_pay: 8000.4, calculation_trace: { context: {}, provenance: { paidDays: null, attendanceEmployeeSummary: { present_days: 24 }, salaryInputs: { paidLeaveApplied: 0 } } } };
const info = { company: "Others 1", month: "2026-11-01", status: "approved", payDate: "2026-12-10", holidays: ["2026-11-09", "2026-11-24"], tableText: "0+ days → 0 Sundays" };

test("days are broken up into present, Sundays, holidays, paid leave and days cut", () => {
  const b = dayBreakup(tableRow);
  assert.deepEqual([b.kind, b.inMonth, b.present, b.sundays, b.holidays, b.paidLeave, b.extraUnpaid, b.paid, b.notPaid], ["table", 30, 20, 5, 2, 1, 1, 27, 3]);
  assert.equal(b.present + b.sundays + b.holidays + b.paidLeave - b.extraUnpaid, b.paid);
});
test("a company paid as marked shows the remainder as weekly off / holiday paid as marked", () => {
  const b = dayBreakup(markedRow);
  assert.deepEqual([b.kind, b.present, b.offPaid, b.paid, b.notPaid], ["marked", 24, 4, 28, 2]);
});
test("pay is broken up into rate, earned salary, overtime, gross, advance and net", () => {
  const p = payBreakup(tableRow);
  assert.deepEqual([p.monthly, p.earned, p.overtimeHours, p.overtimePay, p.gross, p.advance, p.deductions, p.net], [9000, 8100, 2, 1300, 9400, 1000, 1000, 8400]);
  assert.equal(p.earned + p.overtimePay, p.gross);
});
test("totals add every column", () => {
  const t = registerTotals([tableRow, markedRow]);
  assert.equal(t.people, 2); assert.equal(t.advance, 1000); assert.equal(t.overtimePay, 1300); assert.equal(Math.round(t.net), 16400);
});
test("the month at a glance: days, Sundays, holidays, working days", () => {
  const f = monthFacts(info);
  assert.deepEqual([f.days, f.sundays, f.holidays, f.workingDays], [30, 5, 2, 23]);
  assert.match(f.rows[1][1], /5 \(1, 8, 15, 22, 29 November\)/);
  assert.match(f.rows[2][1], /2 \(Mon 9 Nov, Tue 24 Nov\)/);
  assert.equal(f.rows[4][1], "0+ days → 0 Sundays");
  assert.match(monthFacts({ ...info, tableText: null }).rows[4][1], /as marked/);
});
test("month title and file name", () => {
  assert.equal(monthTitle("2026-11-01"), "November 2026");
  assert.equal(registerFileName(info, "pdf"), "salary-register-others-1-2026-11.pdf");
});
const grid = [{ from: 0, sundays: 0, holidays: 0 }, { from: 7, sundays: 1, holidays: 0 }, { from: 13, sundays: 2, holidays: 1 }, { from: 17, sundays: 3, holidays: 2 }, { from: 19, sundays: 4, holidays: 2 }, { from: 21, sundays: 5, holidays: 2 }];
test("band labels", () => assert.deepEqual(bandLabels(grid), ["0 to 6.5", "7 to 12.5", "13 to 16.5", "17 to 18.5", "19 to 20.5", "21 and above"]));
test("remarks: how the days are made up, then anything unusual", () => {
  assert.equal(remarkFor(tableRow, "2026-11-01"), "20 + 5 Sun + 2 Hol + 1 paid leave - 1 cut = 27");
  const joined = { ...tableRow, date_joined: "2026-11-12", last_working_date: "2026-11-20", input_note: "Gave notice", calculation_trace: { ...tableRow.calculation_trace, provenance: { paidDays: { presentDays: 6, sundaysGranted: 0, holidaysGranted: 0, paidLeave: 0 }, salaryInputs: { noSalary: true } } } };
  assert.equal(remarkFor(joined, "2026-11-01"), "6 present · Joined 12 Nov · Left 20 Nov · No salary · Gave notice");
  const owing = { ...tableRow, calculation_trace: { ...tableRow.calculation_trace, context: { ...tableRow.calculation_trace.context, ADVANCE_BALANCE: 6000, ADVANCE_ADJUSTED: 1000 } } };
  assert.match(remarkFor(owing, "2026-11-01"), /Advance left 5,000/);
  assert.equal(remarkFor({ ...joined, payable_days: 4, date_joined: "2025-01-01", last_working_date: null, input_note: null, calculation_trace: { ...joined.calculation_trace, provenance: { paidDays: { presentDays: 3, sundaysGranted: 1, holidaysGranted: 0, paidLeave: 0 }, salaryInputs: {} } } }, "2026-11-01"), "3 + 1 Sun = 4");
});
test("PDF for companies on the paid-days table: month at a glance, then ONE list with the 12 columns and a signature column", () => {
  const withAdvance = { ...tableRow, calculation_trace: { ...tableRow.calculation_trace, context: { ...tableRow.calculation_trace.context, ADVANCE_BALANCE: 3000, ADVANCE_ADJUSTED: 1000 } } };
  const quiet = { ...markedRow, calculation_trace: { context: { MONTHLY_BASIC: 8000, MONTHLY_ALLOWANCES: 0 }, lines: [], provenance: { paidDays: { presentDays: 24, sundaysGranted: 4, holidaysGranted: 0, paidLeave: 0 }, salaryInputs: {} } } };
  const blocks = registerBlocks({ ...info, table: grid }, [quiet, withAdvance]);
  assert.match(blocks[0].text, /Others 1 - November 2026/);
  assert.equal(blocks[1].text, "Month at a glance");
  const tables = blocks.filter(block => block.kind === "table");
  assert.equal(tables.length, 3, "days / sundays / holidays box, the grants table, the list");
  assert.deepEqual(tables[0].rows[0], ["30", "5 (1, 8, 15, 22, 29 November)", "2 (Mon 9 Nov, Tue 24 Nov)", "23"]);
  assert.deepEqual(tables[1].rows, [["Sundays paid", "0", "1", "2", "3", "4", "5"], ["Holidays paid", "0", "0", "1", "2", "2", "2"]]);
  const list = tables[2];
  assert.deepEqual(list.columns.map(column => column.header), ["#", "Employee", "Days present", "Total days paid", "OT hours", "OT pay", "Monthly salary", "Gross pay", "Total advance", "Advance deducted", "Net payable", "Remarks", "Signature"]);
  assert.equal(list.rows[0][1], "Amit Kumar (001)"); assert.equal(list.rows[1][1], "BHAI SINGH (002)");
  const bhai = list.rows[1];
  assert.deepEqual([bhai[2], bhai[3], bhai[4], bhai[5], bhai[6], bhai[7], bhai[8], bhai[9], bhai[10], bhai[12]], ["20", "27", "2", "1,300", "9,000", "9,400", "3,000", "1,000", "8,400", ""]);
  assert.match(bhai[11], /20 \+ 5 Sun/);
  for (const row of list.rows) assert.equal(row.length, list.columns.length);
  assert.equal(list.foot.length, list.columns.length);
  assert.ok(list.grid && list.zebra && list.minRowHeight >= 24 && list.size >= 9.5);
  assert.deepEqual(list.boldColumns, [3, 10]);
  assert.equal(list.rows[0][4], "-"); assert.equal(list.rows[0][8], "-");
});
test("PDF keeps PF, ESI and welfare fund columns when a company has them, and the optional ones off when it does not", () => {
  const withPf = { ...markedRow, calculation_trace: { ...markedRow.calculation_trace, context: { MONTHLY_BASIC: 8000, PF_EMPLOYEE: 600, ESI_EMPLOYEE: 70, LWF_EMPLOYEE: 5, OVERTIME_HOURS: 2, ADVANCE_ADJUSTED: 300 }, lines: [{ code: "OVERTIME_PAY", amount: 400 }, { code: "ADVANCE_RECOVERY", amount: 300 }] } };
  const full = registerBlocks(info, [withPf]).find(block => block.kind === "table");
  assert.ok(["PF", "ESI", "Welfare fund", "Overtime", "Advance deducted"].every(name => full.columns.some(column => column.header === name)));
  const plain = registerBlocks(info, [{ ...markedRow, calculation_trace: { context: {}, provenance: { paidDays: null, attendanceEmployeeSummary: { present_days: 24 } } } }]).find(block => block.kind === "table");
  assert.deepEqual(plain.columns.map(column => column.header).slice(2, 5), ["Days present", "Weekly off / holiday", "Paid leave"]);
  assert.ok(!plain.columns.some(column => ["Days cut", "Overtime", "Advance deducted"].includes(column.header)));
  assert.equal(plain.rows[0][3], "4");
});
test("CSV has every breakup column, a total row and defuses formulas", () => {
  const lines = registerCsv([tableRow, markedRow]).replace("﻿", "").split("\r\n");
  assert.equal(lines.length, 4);
  const header = lines[0].split(",");
  assert.match(lines[0], /^Staff code,Name,Position,Days in month,Days present,Sundays granted,Holidays granted/);
  assert.ok(lines[1].includes("'=cmd()"));
  assert.match(lines[3], /Total \(2 people\)/);
  assert.equal(lines[2].split(",").length, header.length);
});

test("leave with wages shows as its own columns, in the remarks and in the earned split", () => {
  const lww = { ...tableRow, gross_earnings: 10400, net_pay: 9400, calculation_trace: { ...tableRow.calculation_trace, lines: [...tableRow.calculation_trace.lines, { code: "LWW_PAY", amount: 1000 }], provenance: { ...tableRow.calculation_trace.provenance, salaryInputs: { extraUnpaidApplied: 1, lwwDays: 1.5 } } } };
  const pay = payBreakup(lww);
  assert.equal(pay.lwwPay, 1000); assert.equal(pay.lwwDays, 1.5); assert.equal(pay.earned, 10400 - 1300 - 1000);
  assert.match(remarkFor(lww, "2026-11-01"), /LWW 1\.5 days/);
  const blocks = registerBlocks(info, [lww, tableRow]);
  const list = blocks.filter(b => b.kind === "table").pop();
  assert.ok(list.columns.some(c => c.header === "LWW pay"));
  for (const row of list.rows) assert.equal(row.length, list.columns.length);
  assert.equal(list.foot.length, list.columns.length);
  const plain = registerBlocks(info, [tableRow]).filter(b => b.kind === "table").pop();
  assert.ok(!plain.columns.some(c => c.header === "LWW pay"));
  assert.match(registerCsv([lww], info), /Leave with wages pay/);
});

test("a row set to the agency sheet shows its days as per the sheet, not as off/holiday days", () => {
  const row = { ...markedRow, payable_days: 15, calendar_days: 30, calculation_trace: { ...markedRow.calculation_trace, provenance: { ...markedRow.calculation_trace.provenance, agencySheet: { adopted: true } } } };
  const b = dayBreakup(row);
  assert.equal(b.agency, true); assert.equal(b.paid, 15); assert.equal(b.offPaid, 0);
  assert.match(remarkFor(row, "2026-11-01"), /15 days as per agency sheet/);
});
