import test from "node:test";
import assert from "node:assert/strict";
import { dayBreakup, monthFacts, monthTitle, payBreakup, registerBlocks, registerCsv, registerFileName, registerTotals } from "../lib/payroll-register-report.ts";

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
test("PDF: glance, then a days table and a pay table, sorted by name, same column count in every row", () => {
  const blocks = registerBlocks(info, [tableRow, { ...markedRow, calculation_trace: tableRow.calculation_trace }]);
  assert.match(blocks[0].text, /Others 1 - November 2026/);
  const tables = blocks.filter(block => block.kind === "table");
  assert.equal(tables.length, 3);
  const [glance, days, pay] = tables;
  assert.equal(glance.rows.at(-1)[0], "People paid");
  assert.equal(days.rows[0][1], "Amit Kumar (001)"); assert.equal(days.rows[1][1], "BHAI SINGH (002)");
  assert.deepEqual(days.columns.map(column => column.header).slice(2), ["Days in month", "Days present", "Sundays granted", "Holidays granted", "Paid leave", "Days cut", "Total days paid", "Days not paid"]);
  for (const table of [days, pay]) for (const row of table.rows) assert.equal(row.length, table.columns.length);
  assert.equal(pay.foot.length, pay.columns.length); assert.equal(pay.foot[13], "Rs 16,400");
});
test("PDF for a company paid as marked has one weekly off / holiday column instead of Sundays and holidays", () => {
  const days = registerBlocks({ ...info, tableText: null }, [markedRow]).filter(block => block.kind === "table")[1];
  assert.ok(days.columns.some(column => column.header === "Weekly off / holiday"));
  assert.ok(!days.columns.some(column => column.header === "Sundays granted"));
  assert.equal(days.rows[0][4], "4");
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
