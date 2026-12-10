// Rules for running advances (money given to staff and taken back from salary). Pure functions, unit tested (tests/advance-rules.test.mjs).
// A person's balance is the sum of their ledger entries: opening balance / advance given / correction add, deductions from salary subtract.

export type SheetRow = { line: number; sourceName: string; sourceCode: string | null; amount: number };
export type SheetParse = { rows: SheetRow[]; statedTotal: number | null; statedCount: number | null };

/** "₹2,00,000.00" -> 200000. NaN when it is not an amount. */
export function parseMoney(text: string): number {
  const cleaned = String(text).replace(/₹|rs\.?|inr/gi, "").replace(/[,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(cleaned) ? Math.round(Number(cleaned) * 100) / 100 : NaN;
}

const AMOUNT_AT_END = /(?<![A-Za-z\-\d,.])((?:₹|rs\.?\s*|inr\s*)?\d[\d,]*(?:\.\d+)?)\s*$/i;
const FILLER = /^(-|active|inactive|closed|settled)$/i;
const HEADER_WORDS = /^(worker|site\s*\/?\s*department|status|outstanding|name|employee|amount|balance)(\s|$)/i;
const STATUS_WORDS = /\b(active|inactive|closed|settled)\b/gi;
const CODE = /\b([A-Za-z]{2,5}-?\d{1,5})\b/;

/**
 * Reads a pasted advance list (for example the "Worker Advance Tracker - Outstanding list" copied from the tracker). One row per person:
 * name, an optional code (IMP-005), optional site / status columns and the amount outstanding at the end of the line. The cells may also
 * arrive on separate lines (name, code, ..., amount). Header, footer and "Total: ... N account(s)" lines are skipped; the stated total and
 * count are returned so they can be checked against the rows.
 */
export function parseAdvanceSheet(text: string): SheetParse {
  const rows: SheetRow[] = []; let statedTotal: number | null = null; let statedCount: number | null = null; let pending: string[] = [];
  const lines = String(text ?? "").split(/\r?\n/).map(line => line.replace(/\t/g, " | ").replace(/\s+/g, " ").trim()).filter(Boolean);
  lines.forEach((line, index) => {
    if (/total\s*:/i.test(line)) { const found = line.match(/total\s*:\s*([^|]*)$/i); if (found) { const value = parseMoney(found[1]); if (!Number.isNaN(value)) statedTotal = value; } const count = line.match(/(\d+)\s*account/i); if (count) statedCount = Number(count[1]); pending = []; return; }
    if (HEADER_WORDS.test(line) || /advance tracker|outstanding list|save to pdf|about:blank|^\d+\/\d+$/i.test(line)) { pending = []; return; }
    const match = line.match(AMOUNT_AT_END);
    const amountText = match ? match[1].trim() : "";
    // A bare number counts as an amount only when it is clearly money (₹ / Rs, grouped with commas, or with decimals) or the line has a name before it.
    const rest = match ? line.slice(0, line.length - match[0].length).replace(/[|]/g, " ").replace(STATUS_WORDS, " ").replace(/\s+-\s+/g, " ").replace(/\s+/g, " ").trim() : "";
    const clearlyMoney = /₹|rs|inr|,|\./i.test(amountText);
    const hasLetters = /[a-z]{2,}/i.test(rest) || pending.some(item => /[a-z]{2,}/i.test(item));
    if (!match || !(clearlyMoney || /[a-z]{2,}/i.test(rest)) || !hasLetters) { const kept = line.replace(/[|]/g, " ").replace(/\s+/g, " ").trim(); if (!FILLER.test(kept) && /[a-z0-9]{2,}/i.test(kept)) pending.push(kept); return; }
    const amount = parseMoney(amountText);
    if (Number.isNaN(amount)) { pending.push(line); return; }
    let name = ""; let code: string | null = null;
    const codeInRest = rest.match(CODE);
    if (rest && /[a-z]{2,}/i.test(rest.replace(CODE, ""))) {
      if (codeInRest && codeInRest.index !== undefined && codeInRest.index > 0) { name = rest.slice(0, codeInRest.index).trim(); code = codeInRest[1]; }
      else { name = rest.replace(CODE, " ").trim(); code = codeInRest ? codeInRest[1] : null; }
    } else {
      const names = pending.filter(item => /[a-z]{2,}/i.test(item.replace(CODE, "")) && !CODE.test(item));
      name = (names[0] || pending.find(item => /[a-z]{2,}/i.test(item.replace(CODE, ""))) || "").replace(CODE, "").trim();
      const codeLine = [...pending, rest].find(item => CODE.test(item) && item.replace(CODE, "").trim().length < 4);
      code = codeLine ? (codeLine.match(CODE) as RegExpMatchArray)[1] : null;
    }
    name = name.replace(/\s+-\s*$/, "").trim();
    if (name && amount > 0) rows.push({ line: index + 1, sourceName: name, sourceCode: code, amount });
    pending = [];
  });
  return { rows, statedTotal, statedCount };
}

// ---- Matching names on the sheet with staff ----
const NOISE = new Set(["temp", "security", "kitchen", "sweepress", "sweeper", "worker", "office", "labour", "driver", "helper"]);
export const nameTokens = (name: string): string[] => String(name ?? "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(token => token && !NOISE.has(token));
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) { let previous = row[0]; row[0] = i; for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1)); previous = keep; } }
  return row[b.length];
}
const close = (a: string, b: string) => { if (a === b) return true; const longest = Math.max(a.length, b.length); return longest >= 5 ? distance(a, b) <= 2 : longest >= 3 ? distance(a, b) <= 1 : false; };

export type Person = { id: string; code: string; name: string; company?: string };
export type Suggestion = { level: "exact" | "likely" | "choose" | "none"; candidates: { id: string; score: number }[] };

/** Who on the staff list is this name on the sheet? exact = the same name once; likely = one close match; choose = a few possible people; none = nobody close. */
export function suggestMatch(sourceName: string, people: Person[]): Suggestion {
  const source = nameTokens(sourceName);
  if (!source.length) return { level: "none", candidates: [] };
  const scored = people.map(person => {
    const staff = nameTokens(person.name); const used = new Set<number>(); let matched = 0; let same = 0;
    for (const token of source) { const at = staff.findIndex((other, index) => !used.has(index) && other === token); if (at >= 0) { used.add(at); matched++; same++; continue; } const near = staff.findIndex((other, index) => !used.has(index) && close(token, other)); if (near >= 0) { used.add(near); matched++; } }
    const score = matched / Math.max(source.length, staff.length, 1);
    return { id: person.id, score, matched, same, staffLength: staff.length, identical: same === source.length && staff.length === source.length };
  }).filter(item => item.matched > 0).sort((a, b) => b.score - a.score);
  const candidates = scored.filter(item => item.score >= 0.5).slice(0, 5).map(item => ({ id: item.id, score: Math.round(item.score * 100) / 100 }));
  if (!candidates.length) return { level: "none", candidates: [] };
  const identical = scored.filter(item => item.identical);
  if (identical.length === 1) return { level: "exact", candidates };
  const best = scored[0]; const second = scored[1];
  if (identical.length === 0 && best.matched === source.length && best.staffLength - best.matched <= 1 && (!second || second.score < 0.6) && (source.length >= 2 || candidates.length === 1)) return { level: "likely", candidates };
  return { level: "choose", candidates };
}

// ---- The monthly deduction ----
/** What can be taken this month: what you typed, never more than the person owes. */
export function planDeduction(input: { balance: number; typed: number }): { deduct: number; capped: boolean } {
  const balance = Math.max(0, Number(input.balance) || 0); const typed = Math.max(0, Number(input.typed) || 0);
  return { deduct: Math.min(typed, balance), capped: typed > balance };
}

/** Warnings shown beside the Advance box in Salary inputs. */
export function advanceWarnings(input: { balance: number; typed: number; monthlyPay?: number | null }): string[] {
  const out: string[] = []; const typed = Math.max(0, Number(input.typed) || 0); const balance = Math.max(0, Number(input.balance) || 0);
  if (typed > 0 && balance > 0 && typed > balance) out.push(`More than the balance (${Math.round(balance)}): only ${Math.round(balance)} will be taken.`);
  const take = Math.min(typed, balance > 0 ? balance : typed);
  if (take > 0 && input.monthlyPay && take > input.monthlyPay) out.push("More than a full month's salary.");
  return out;
}

/** What is actually taken from the balance when the month is paid: the deduction, but never more than the pay left after the other deductions (the take-home cannot go below zero). */
export function recoverableAtPayment(input: { ledgerDeduct: number; gross: number; deductions: number; recoveryLine: number }): number {
  const otherDeductions = Math.max(0, input.deductions - input.recoveryLine);
  return Math.max(0, Math.min(input.ledgerDeduct, input.gross - otherDeductions));
}

export const sumBalance = (amounts: (number | string)[]) => Math.round(amounts.reduce<number>((total, value) => total + Number(value || 0), 0) * 100) / 100;
