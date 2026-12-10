import test from "node:test";
import assert from "node:assert/strict";
import { applySalaryInputs, cleanInput, financialYearMonths, financialYearOf, lwwPay, NO_INPUT } from "../lib/payroll-input-rules.ts";

const facts = { expectedDays: 31, unpaidDays: 2, approvedOvertimeHours: 0, overtimeRate: 0, monthlyBasic: 9000, calendarDays: 31 };

test("no input changes nothing", () => {
  const r = applySalaryInputs(facts, NO_INPUT);
  assert.equal(r.payableDays, 29); assert.equal(r.unpaidDays, 2); assert.equal(r.paidLeaveApplied, 0);
});

test("paid leave turns unpaid days into paid days", () => {
  const r = applySalaryInputs(facts, { ...NO_INPUT, paidLeaveDays: 1 });
  assert.equal(r.payableDays, 30); assert.equal(r.unpaidDays, 1); assert.equal(r.paidLeaveApplied, 1);
});

test("paid leave can never be more than the unpaid days (Ritika: 30 paid + 1 leave = 31)", () => {
  const r = applySalaryInputs({ ...facts, unpaidDays: 1 }, { ...NO_INPUT, paidLeaveDays: 5 });
  assert.equal(r.payableDays, 31); assert.equal(r.paidLeaveApplied, 1);
});

test("a part-month person: 20 employed days, 5 unpaid, 2 paid leave -> 17 paid days (Ramandeep)", () => {
  const r = applySalaryInputs({ ...facts, expectedDays: 20, unpaidDays: 5 }, { ...NO_INPUT, paidLeaveDays: 2 });
  assert.equal(r.payableDays, 17);
});

test("half days of paid leave work", () => {
  const r = applySalaryInputs(facts, { ...NO_INPUT, paidLeaveDays: 0.5 });
  assert.equal(r.payableDays, 29.5);
});

test("no salary pays nothing, whatever else is typed", () => {
  const r = applySalaryInputs({ ...facts, approvedOvertimeHours: 4 }, { paidLeaveDays: 2, overtimeHours: 3, advanceDeducted: 500, noSalary: true });
  assert.equal(r.payableDays, 0); assert.equal(r.overtimeHours, 0); assert.equal(r.advanceFromInput, 0); assert.equal(r.paidLeaveApplied, 0); assert.equal(r.noSalary, true);
});

test("overtime adds to approved hours and uses basic / days / 8 when no rate is set", () => {
  const r = applySalaryInputs({ ...facts, approvedOvertimeHours: 2 }, { ...NO_INPUT, overtimeHours: 3 });
  assert.equal(r.overtimeHours, 5); assert.equal(r.overtimeRate, 36.29);
  assert.equal(applySalaryInputs({ ...facts, overtimeRate: 50 }, NO_INPUT).overtimeRate, 50);
});

test("cleanInput removes negatives, rounds leave to half days and reads text flags", () => {
  assert.deepEqual(cleanInput({ paidLeaveDays: "1.3", overtimeHours: -2, advanceDeducted: "500", noSalary: "true" }), { paidLeaveDays: 1.5, extraUnpaidDays: 0, lwwDays: 0, overtimeHours: 0, advanceDeducted: 500, noSalary: true });
  assert.deepEqual(cleanInput({}), NO_INPUT);
  assert.equal(cleanInput({ paidLeaveDays: "abc" }).paidLeaveDays, 0);
});

test("extra unpaid days take days off on top of attendance (Aishwerya: 31 paid by attendance, sheet pays 28)", () => {
  const r = applySalaryInputs({ ...facts, unpaidDays: 0 }, { ...NO_INPUT, extraUnpaidDays: 3 });
  assert.equal(r.payableDays, 28); assert.equal(r.unpaidDays, 3); assert.equal(r.extraUnpaidApplied, 3);
});

test("extra unpaid days add to the attendance's unpaid days and work in half days", () => {
  const r = applySalaryInputs(facts, { ...NO_INPUT, extraUnpaidDays: 1.5 });
  assert.equal(r.unpaidDays, 3.5); assert.equal(r.payableDays, 27.5);
});

test("extra unpaid days can never take more than the days still paid", () => {
  const r = applySalaryInputs({ ...facts, expectedDays: 10, unpaidDays: 4 }, { ...NO_INPUT, extraUnpaidDays: 30 });
  assert.equal(r.payableDays, 0); assert.equal(r.extraUnpaidApplied, 6);
});

test("paid leave is applied first, then the extra unpaid days", () => {
  const r = applySalaryInputs(facts, { ...NO_INPUT, paidLeaveDays: 2, extraUnpaidDays: 1 });
  assert.equal(r.unpaidDays, 1); assert.equal(r.payableDays, 30);
});

test("cleanInput keeps extra unpaid days in half days and never negative", () => {
  assert.equal(cleanInput({ extraUnpaidDays: "2.3" }).extraUnpaidDays, 2.5);
  assert.equal(cleanInput({ extraUnpaidDays: -4 }).extraUnpaidDays, 0);
});

test("leave with wages is days x daily basic, rounded, and nothing for no salary", () => {
  assert.equal(lwwPay(2, 12000, 30), 800);
  assert.equal(lwwPay(1.5, 9000, 31), 435);
  assert.equal(lwwPay(2, 12000, 30, true), 0);
  assert.equal(lwwPay(0, 12000, 30), 0);
  assert.equal(cleanInput({ lwwDays: "2.3" }).lwwDays, 2.5);
  assert.equal(cleanInput({ lwwDays: 99 }).lwwDays, 31);
});

test("financial year runs April to March and is named by its starting year", () => {
  assert.equal(financialYearOf("2026-04-01"), 2026);
  assert.equal(financialYearOf("2027-03-31"), 2026);
  assert.equal(financialYearOf("2026-11"), 2026);
  assert.equal(financialYearOf("2027-01-10"), 2026);
  assert.deepEqual(financialYearMonths(2026), ["2026-04","2026-05","2026-06","2026-07","2026-08","2026-09","2026-10","2026-11","2026-12","2027-01","2027-02","2027-03"]);
});

test("the leave with wages record has one row per person with a column for each month", async () => {
  const { lwwRecord } = await import("../lib/payroll-input-rules.ts");
  const r = lwwRecord([
    { employeeId: "a", code: "1", name: "Asha", month: "2026-11", days: 2, amount: 800, status: "paid" },
    { employeeId: "a", code: "1", name: "Asha", month: "2027-01", days: 1, amount: 400, status: "review" },
    { employeeId: "b", code: "2", name: "Bikram", month: "2026-11", days: 1.5, amount: 500, status: "paid" },
    { employeeId: "c", code: "3", name: "Chitra", month: "2026-03", days: 3, amount: 900, status: "paid" },
    { employeeId: "d", code: "4", name: "Dev", month: "2026-12", days: 0, amount: 0, status: "paid" },
  ], 2026);
  assert.deepEqual(r.people.map(p => p.name), ["Asha", "Bikram"]);
  assert.equal(r.people[0].totalDays, 3); assert.equal(r.people[0].totalAmount, 1200);
  assert.equal(r.monthTotals["2026-11"].days, 3.5); assert.equal(r.totalDays, 4.5); assert.equal(r.totalAmount, 1700);
  assert.equal(r.months[0], "2026-04"); assert.equal(r.months[11], "2027-03");
});
