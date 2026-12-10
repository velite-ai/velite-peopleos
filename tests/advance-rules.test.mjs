import test from "node:test";
import assert from "node:assert/strict";
import { advanceWarnings, nameTokens, parseAdvanceSheet, parseMoney, planDeduction, recoverableAtPayment, suggestMatch, sumBalance } from "../lib/advance-rules.ts";

test("money", () => {
  assert.equal(parseMoney("₹2,00,000.00"), 200000);
  assert.equal(parseMoney("Rs 3,842"), 3842);
  assert.ok(Number.isNaN(parseMoney("abc")));
});

// The tracker's outstanding list, copied as one line per person.
const oneLine = `Worker Advance Tracker
Outstanding list | 14 account(s) | Total: ₹4,33,842.00
Worker	Site / Department	Status	Outstanding
Gurcharan Singh Temp IMP-005 - active ₹2,00,000.00
Sunita (Sarita Devi) IMP-014 - active ₹1,00,000.00
Gurwinder Kaur Sweepress IMP-060 Sweepress active ₹4,000.00
SARABJEET KAUR IMP-041 - active ₹3,842.00
Reena IMP-50 - active ₹1,000.00
Choose Save to PDF in the print dialog.`;
test("a pasted list, one line per person", () => {
  const parsed = parseAdvanceSheet(oneLine);
  assert.deepEqual(parsed.rows.map(row => [row.sourceName, row.sourceCode, row.amount]), [["Gurcharan Singh Temp", "IMP-005", 200000], ["Sunita (Sarita Devi)", "IMP-014", 100000], ["Gurwinder Kaur Sweepress", "IMP-060", 4000], ["SARABJEET KAUR", "IMP-041", 3842], ["Reena", "IMP-50", 1000]]);
  assert.equal(parsed.statedTotal, 433842); assert.equal(parsed.statedCount, 14);
});

// The same list when each cell lands on its own line.
const cells = `Worker
Site / Department
Status
Outstanding
Ashok Kumar
IMP-031
-
active
₹50,000.00
Sachin Sakharwal
IMP-020
-
active
₹25,000.00
12/10/26, 11:46 AM
1/2`;
test("a pasted list with one cell per line", () => {
  const parsed = parseAdvanceSheet(cells);
  assert.deepEqual(parsed.rows.map(row => [row.sourceName, row.sourceCode, row.amount]), [["Ashok Kumar", "IMP-031", 50000], ["Sachin Sakharwal", "IMP-020", 25000]]);
});
test("tab separated rows with a plain amount", () => {
  const parsed = parseAdvanceSheet("Taranpreet kaur\tIMP-021\t-\tactive\t21000\nGurdeep Kaur\tIMP-009\t-\tactive\t10000");
  assert.deepEqual(parsed.rows.map(row => [row.sourceName, row.amount]), [["Taranpreet kaur", 21000], ["Gurdeep Kaur", 10000]]);
});

const staff = [
  { id: "a", code: "005", name: "GURDEEP KAUR" }, { id: "b", code: "041", name: "SARABJEET KAUR BHUNDRI" }, { id: "c", code: "018", name: "REENA" },
  { id: "d", code: "007", name: "GURWINDER KAUR" }, { id: "e", code: "054", name: "kulwant kaur" }, { id: "f", code: "010", name: "SURJEET KAUR" }, { id: "g", code: "011", name: "GURDEEP KAUR NAVO" },
];
test("name tokens leave out labels like Temp, Security, Kitchen", () => {
  assert.deepEqual(nameTokens("Gurwinder Kaur Sweepress"), ["gurwinder", "kaur"]);
  assert.deepEqual(nameTokens("Sunita (Sarita Devi)"), ["sunita", "sarita", "devi"]);
});
test("matching names with staff", () => {
  assert.equal(suggestMatch("Reena", staff).level, "exact");
  assert.equal(suggestMatch("Reena", staff).candidates[0].id, "c");
  assert.equal(suggestMatch("Gurwinder Kaur Sweepress", staff).level, "exact");
  const gurdeep = suggestMatch("Gurdeep Kaur", staff);
  assert.equal(gurdeep.level, "exact", "the one whose name is exactly Gurdeep Kaur");
  assert.equal(gurdeep.candidates[0].id, "a");
  assert.equal(suggestMatch("Surjit kaur", staff).level, "likely", "spelling differs a little");
  assert.equal(suggestMatch("SARABJEET KAUR", staff).level, "likely", "staff name has an extra surname");
  assert.equal(suggestMatch("Nobody Here", staff).level, "none");
  assert.equal(suggestMatch("Kaur", staff).level, "choose", "a single common word is never decided for you");
});

test("deduction: what you type, never more than the balance", () => {
  assert.deepEqual(planDeduction({ balance: 5000, typed: 1000 }), { deduct: 1000, capped: false });
  assert.deepEqual(planDeduction({ balance: 500, typed: 1000 }), { deduct: 500, capped: true });
  assert.deepEqual(planDeduction({ balance: 0, typed: 1000 }), { deduct: 0, capped: true });
  assert.deepEqual(planDeduction({ balance: 5000, typed: 0 }), { deduct: 0, capped: false });
});
test("warnings beside the Advance box", () => {
  assert.deepEqual(advanceWarnings({ balance: 5000, typed: 1000, monthlyPay: 9000 }), []);
  assert.match(advanceWarnings({ balance: 500, typed: 1000 })[0], /only 500 will be taken/);
  assert.match(advanceWarnings({ balance: 50000, typed: 12000, monthlyPay: 9000 })[0], /full month/);
});
test("at payment the balance goes down by what the pay could bear", () => {
  assert.equal(recoverableAtPayment({ ledgerDeduct: 1000, gross: 9000, deductions: 1000, recoveryLine: 1000 }), 1000);
  assert.equal(recoverableAtPayment({ ledgerDeduct: 12000, gross: 9000, deductions: 12000, recoveryLine: 12000 }), 9000);
  assert.equal(recoverableAtPayment({ ledgerDeduct: 1000, gross: 600, deductions: 1100, recoveryLine: 1000 }), 500);
  assert.equal(recoverableAtPayment({ ledgerDeduct: 1000, gross: 0, deductions: 1000, recoveryLine: 1000 }), 0);
});
test("balance is the sum of the entries", () => assert.equal(sumBalance([200000, "-1000", 500.5, -0.5]), 199500));
