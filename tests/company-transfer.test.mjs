import test from "node:test";
import assert from "node:assert/strict";
import { effectiveDateProblem, suggestNextCode, transferBlockers, validStaffCode } from "../lib/company-transfer-rules.ts";

test("a transfer takes effect on the 1st of a month, after the joining date", () => {
  assert.equal(effectiveDateProblem("2026-12-01", "2025-03-04"), null);
  assert.match(effectiveDateProblem("2026-12-15", null), /1st of a month/);
  assert.match(effectiveDateProblem("", null), /Choose the date/);
  assert.match(effectiveDateProblem("2026-12-01", "2026-12-01"), /after the day the person joined/);
});

test("the next staff code follows the company's own style", () => {
  assert.equal(suggestNextCode(["VS-007", "VS-012", "VS-009", "X-1"]), "VS-013");
  assert.equal(suggestNextCode(["001", "002", "010"]), "011");
  assert.equal(suggestNextCode(["9", "10"]), "11");
  assert.equal(suggestNextCode(["A-5"], new Set(["a-6"])), "A-7");
  assert.equal(suggestNextCode(["no digits"]), "");
  assert.equal(suggestNextCode([]), "");
});

test("staff codes use plain characters only", () => {
  assert.equal(validStaffCode("VS-013"), true); assert.equal(validStaffCode("A/12.b_3"), true);
  assert.equal(validStaffCode(" bad"), false); assert.equal(validStaffCode("a b"), false); assert.equal(validStaffCode(""), false);
});

test("closed or started months stop a transfer, in plain words", () => {
  assert.deepEqual(transferBlockers({ results: [], inputs: [], attendanceMonths: [{ company: "Others 1", month: "December 2026", status: "open" }] }), []);
  const out = transferBlockers({ results: [{ company: "Others 1", month: "December 2026" }], inputs: [{ company: "Others 1", month: "December 2026" }], attendanceMonths: [{ company: "Velite Sciences Pvt Ltd", month: "December 2026", status: "locked" }, { company: "Others 1", month: "December 2026", status: "review" }] });
  assert.equal(out.length, 4);
  assert.match(out[0], /December 2026 salary has already been calculated for Others 1/);
  assert.match(out[2], /locked for Velite Sciences/); assert.match(out[3], /under checking for Others 1/);
});
