import test from "node:test";
import assert from "node:assert/strict";
import { monthTitle, registerBlocks, registerCsv, registerFileName, registerTotals } from "../lib/payroll-register-report.ts";

const rows = [
  { employee_code: "002", employee_name: "BHAI SINGH", position: "Worker", calendar_days: 30, payable_days: 28.5, gross_earnings: 10000, deductions: 600, net_pay: 9400, calculation_trace: { context: { PF_EMPLOYEE: 600 } } },
  { employee_code: "001", employee_name: "Amit Kumar", position: "=cmd()", calendar_days: 30, payable_days: 30, gross_earnings: 8000.4, deductions: 0, net_pay: 8000.4, calculation_trace: null },
];
const info = { company: "Others 1", month: "2026-11-01", status: "approved", payDate: "2026-12-10" };

test("totals add every column", () => {
  const t = registerTotals(rows);
  assert.equal(t.people, 2); assert.equal(t.pf, 600); assert.equal(Math.round(t.gross), 18000); assert.equal(t.deductions, 600);
});
test("month title and file name", () => {
  assert.equal(monthTitle("2026-11-01"), "November 2026");
  assert.equal(registerFileName(info, "pdf"), "salary-register-others-1-2026-11.pdf");
});
test("PDF blocks are sorted by name and carry a total row", () => {
  const [title, table] = registerBlocks(info, rows);
  assert.match(title.text, /Others 1 - November 2026/);
  assert.equal(table.rows[0][1], "Amit Kumar (001)"); assert.equal(table.rows[1][1], "BHAI SINGH (002)");
  assert.equal(table.rows[1][2], "28.5 of 30"); assert.equal(table.foot[9], "Rs 17,400");
  assert.equal(table.columns.length, table.rows[0].length);
});
test("CSV has a header, a total row and defuses formulas", () => {
  const lines = registerCsv(rows).replace("﻿", "").split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^Staff code,Name,Position/);
  assert.ok(lines[1].includes("'=cmd()"));
  assert.match(lines[3], /Total \(2 people\)/);
});
