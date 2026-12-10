import test from "node:test";
import assert from "node:assert/strict";
import { inputsChangedSinceCalculation, describeTable, currentStepIndex, defaultGuideMonth, defaultPayDate, flagResults, guideSteps, monthEnd } from "../lib/salary-guide-rules.ts";

const state = (attendance, periodStatus, unmarked = 0) => ({ attendance, periodStatus, unmarked });

test("step follows attendance, then the salary month's status", () => {
  assert.equal(currentStepIndex(state("none", null)), 0);
  assert.equal(currentStepIndex(state("review", null)), 0);
  assert.equal(currentStepIndex(state("locked", null)), 1);
  for (const status of ["open", "inputs_pending", "validating", "calculated"]) assert.equal(currentStepIndex(state("locked", status)), 2);
  assert.equal(currentStepIndex(state("locked", "review")), 3);
  assert.equal(currentStepIndex(state("locked", "approved")), 4);
  assert.equal(currentStepIndex(state("locked", "locked")), 5);
  assert.equal(currentStepIndex(state("locked", "paid")), 6);
});

test("a salary month that exists but whose attendance is not locked still shows attendance first", () => {
  assert.equal(guideSteps(state("open", "open")).current, "attendance");
});

test("guideSteps marks done / current / todo and finishes", () => {
  const { steps, current } = guideSteps(state("locked", "review"));
  assert.equal(current, "check");
  assert.deepEqual(steps.map(step => step.state), ["done", "done", "done", "current", "todo", "todo"]);
  assert.equal(guideSteps(state("locked", "paid")).current, "finished");
});

test("default month is the newest unpaid salary month, else the month before today", () => {
  assert.equal(defaultGuideMonth("2026-12-06"), "2026-11");
  assert.equal(defaultGuideMonth("2027-01-03"), "2026-12");
  assert.equal(defaultGuideMonth("2026-12-06", [{ month: "2026-10-01", status: "paid" }]), "2026-11");
  assert.equal(defaultGuideMonth("2026-12-06", [{ month: "2026-10-01", status: "locked" }, { month: "2026-11-01", status: "review" }]), "2026-11");
});

test("month end and pay date", () => {
  assert.equal(monthEnd("2026-11"), "2026-11-30");
  assert.equal(monthEnd("2028-02"), "2028-02-29");
  assert.equal(defaultPayDate("2026-11"), "2026-12-10");
  assert.equal(defaultPayDate("2026-12"), "2027-01-10");
});

test("flags: no days, zero take-home, and a big change from last month", () => {
  const flags = flagResults([
    { employee_code: "1", employee_name: "A", payable_days: 0, net_pay: 0 },
    { employee_code: "2", employee_name: "B", payable_days: 10, net_pay: 0 },
    { employee_code: "3", employee_name: "C", payable_days: 30, net_pay: 12000, prior_net: 20000 },
    { employee_code: "4", employee_name: "D", payable_days: 30, net_pay: 26000, prior_net: 20000 },
    { employee_code: "5", employee_name: "E", payable_days: 30, net_pay: 21000, prior_net: 20000 },
    { employee_code: "6", employee_name: "F", payable_days: 30, net_pay: 21000, prior_net: null },
  ]);
  assert.deepEqual(flags.map(flag => [flag.code, flag.reason]), [["1", "0 days paid"], ["2", "Take-home is ₹0"], ["3", "Down 40% from last month"], ["4", "Up 30% from last month"]]);
});

test("describeTable gives one readable line", () => {
  assert.match(describeTable(null), /automatic/);
  assert.equal(describeTable([{ from: 0, sundays: 0, holidays: 0 }, { from: 7, sundays: 1, holidays: 0 }, { from: 13, sundays: 2, holidays: 1 }, { from: 21, sundays: 5, holidays: 2 }]), "0+ days → 0 Sundays · 7+ days → 1 Sunday · 13+ days → 2 Sundays + 1 holiday · 21+ days → 5 Sundays + 2 holidays");
});

test("an advance that takes the whole pay is called out", () => {
  const flags = flagResults([
    { employee_code: "1", employee_name: "A", payable_days: 30, net_pay: 0, gross_earnings: 9000, advance: 12000 },
    { employee_code: "2", employee_name: "B", payable_days: 30, net_pay: 8000, gross_earnings: 9000, advance: 1000 },
  ]);
  assert.deepEqual(flags.map(flag => [flag.code, flag.reason]), [["1", "Advance deducted (₹12,000) takes the whole pay"]]);
});

test("inputs saved after the last calculation are noticed", () => {
  assert.equal(inputsChangedSinceCalculation("2026-12-10T10:00:00Z", "2026-12-10T10:05:00Z"), true);
  assert.equal(inputsChangedSinceCalculation("2026-12-10T10:05:00Z", "2026-12-10T10:00:00Z"), false);
  assert.equal(inputsChangedSinceCalculation(null, "2026-12-10T10:00:00Z"), false);
  assert.equal(inputsChangedSinceCalculation("2026-12-10T10:00:00Z", null), false);
});
