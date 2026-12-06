import test from "node:test";
import assert from "node:assert/strict";
import { currentStepIndex, defaultGuideMonth, defaultPayDate, flagResults, guideSteps, monthEnd } from "../lib/salary-guide-rules.ts";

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
