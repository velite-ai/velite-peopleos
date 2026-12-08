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
test("PDF is ONE list: a few lines about the month, then a single table with days and pay together", () => {
  const blocks = registerBlocks(info, [tableRow, { ...markedRow, calculation_trace: tableRow.calculation_trace }]);
  assert.match(blocks[0].text, /Others 1 - November 2026/);
  const tables = blocks.filter(block => block.kind === "table");
  assert.equal(tables.length, 1);
  const table = tables[0];
  const text = blocks.filter(block => block.kind === "text").map(block => block.text).join(" | ");
  assert.match(text, /30 days · 5 Sundays \(1, 8, 15, 22, 29 November\) · 2 national holidays \(Mon 9 Nov, Tue 24 Nov\) · 23 working days/);
  assert.match(text, /0\+ days = 0 Sundays/);
  assert.equal(table.rows[0][1], "Amit Kumar (001)"); assert.equal(table.rows[1][1], "BHAI SINGH (002)");
  const headers = table.columns.map(column => column.header);
  assert.deepEqual(headers.slice(0, 7), ["#", "Employee", "Days present", "Sundays", "Holidays", "Paid leave", "Days cut"]);
  assert.ok(headers.includes("Overtime") && headers.includes("Advance deducted") && headers.includes("Net payable"));
  assert.ok(!headers.includes("PF") && !headers.includes("ESI") && !headers.includes("Welfare fund"), "columns nobody has are left out");
  for (const row of table.rows) assert.equal(row.length, table.columns.length);
  assert.equal(table.foot.length, table.columns.length);
  assert.equal(table.foot.at(-1), "Rs 16,400");
  assert.ok(table.size >= 9 && table.zebra);
  assert.deepEqual(table.boldColumns.map(index => headers[index].replace(/ \(of \d+\)/, "")), ["Total days paid", "Net payable"]);
});
test("PDF keeps PF, ESI and welfare fund columns when a company has them, and the optional ones off when it does not", () => {
  const withPf = { ...tableRow, calculation_trace: { ...tableRow.calculation_trace, context: { ...tableRow.calculation_trace.context, PF_EMPLOYEE: 600, ESI_EMPLOYEE: 70, LWF_EMPLOYEE: 5 } } };
  const full = registerBlocks(info, [withPf]).find(block => block.kind === "table");
  assert.ok(["PF", "ESI", "Welfare fund"].every(name => full.columns.some(column => column.header === name)));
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
