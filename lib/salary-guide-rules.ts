// Rules for the Salary guide: which step a company's salary month is at, what to do next, and which people to look at before approving.
// Pure functions, unit tested (tests/salary-guide-rules.test.mjs).

export type GuideStepKey = "attendance" | "start" | "inputs" | "check" | "lock" | "pay";
export type GuideStep = { key: GuideStepKey; title: string; state: "done" | "current" | "todo" };

export type GuideState = {
  attendance: "none" | "open" | "review" | "locked";
  /** People whose attendance days are not all marked (they block locking). */
  unmarked: number;
  /** null = the salary month has not been started. */
  periodStatus: string | null;
};

export const STEP_TITLES: Record<GuideStepKey, string> = {
  attendance: "Attendance locked",
  start: "Salary month started",
  inputs: "Fill the salary inputs and calculate",
  check: "Check and approve",
  lock: "Lock the salary",
  pay: "Mark as paid",
};
const ORDER: GuideStepKey[] = ["attendance", "start", "inputs", "check", "lock", "pay"];

/** The step number (0-based) the month has reached; 6 = everything done. */
export function currentStepIndex(state: GuideState): number {
  if (state.attendance !== "locked") return 0;
  if (!state.periodStatus) return 1;
  if (["open", "inputs_pending", "validating", "calculated"].includes(state.periodStatus)) return 2;
  if (state.periodStatus === "review") return 3;
  if (state.periodStatus === "approved") return 4;
  if (state.periodStatus === "locked") return 5;
  if (state.periodStatus === "paid") return 6;
  return 2;
}

export function guideSteps(state: GuideState): { steps: GuideStep[]; current: GuideStepKey | "finished" } {
  const index = currentStepIndex(state);
  const steps = ORDER.map((key, position): GuideStep => ({ key, title: STEP_TITLES[key], state: position < index ? "done" : position === index ? "current" : "todo" }));
  return { steps, current: index >= ORDER.length ? "finished" : ORDER[index] };
}

/** "2026-11" for the month before today (the usual month to be paying), from an ISO date. */
export function defaultGuideMonth(today: string, periodMonths: { month: string; status: string }[] = []): string {
  const open = periodMonths.filter(item => item.status !== "paid").sort((a, b) => (a.month < b.month ? 1 : -1))[0];
  if (open) return open.month.slice(0, 7);
  const [year, month] = today.slice(0, 7).split("-").map(Number);
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  return `${previous.year}-${String(previous.month).padStart(2, "0")}`;
}

/** Last day of "YYYY-MM" as an ISO date. */
export function monthEnd(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

/** The usual pay date: the 10th of the following month. */
export function defaultPayDate(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number, 10)).toISOString().slice(0, 10);
}

export type ResultLike = { employee_code: string; employee_name: string; payable_days: number | string; net_pay: number | string; prior_net?: number | string | null; gross_earnings?: number | string | null; advance?: number | string | null };
export type Flag = { code: string; name: string; reason: string };
/** Share of change against last month's net pay that makes a person worth a second look. */
export const BIG_CHANGE = 0.25;

/** People to look at before approving: nothing paid, no days paid, or net pay far from last month. */
export function flagResults(rows: ResultLike[]): Flag[] {
  const flags: Flag[] = [];
  for (const row of rows) {
    const net = Number(row.net_pay || 0);
    const days = Number(row.payable_days || 0);
    const base = { code: row.employee_code, name: row.employee_name };
    if (days <= 0) { flags.push({ ...base, reason: "0 days paid" }); continue; }
    const advance = Number(row.advance || 0); const gross = Number(row.gross_earnings || 0);
    if (advance > 0 && gross > 0 && advance >= gross) { flags.push({ ...base, reason: `Advance deducted (₹${Math.round(advance).toLocaleString("en-IN")}) takes the whole pay` }); continue; }
    if (net <= 0) { flags.push({ ...base, reason: "Take-home is ₹0" }); continue; }
    const prior = row.prior_net === null || row.prior_net === undefined ? null : Number(row.prior_net);
    if (prior && prior > 0) {
      const change = (net - prior) / prior;
      if (Math.abs(change) >= BIG_CHANGE) flags.push({ ...base, reason: `${change > 0 ? "Up" : "Down"} ${Math.round(Math.abs(change) * 100)}% from last month` });
    }
  }
  return flags;
}

export type TableRowLike = { from: number; sundays: number; holidays: number };
/** One line saying which paid-days table a month used, so it can be checked at a glance: "0+ → 0 Sundays · 7+ → 1 Sunday · 13+ → 2 Sundays + 1 holiday". */
export function describeTable(table: TableRowLike[] | null | undefined): string {
  if (!table || !table.length) return "the automatic table (worked out from the month's working days)";
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return table.map(row => `${row.from}+ days → ${plural(row.sundays, "Sunday")}${row.holidays ? ` + ${plural(row.holidays, "holiday")}` : ""}`).join(" · ");
}

/** True when the salary inputs, holidays or paid-days table were saved after the last calculation, so the register does not show them yet. */
export function inputsChangedSinceCalculation(calculatedAt: string | Date | null | undefined, inputsChangedAt: string | Date | null | undefined): boolean {
  if (!calculatedAt || !inputsChangedAt) return false;
  const calculated = new Date(calculatedAt).getTime(); const changed = new Date(inputsChangedAt).getTime();
  if (Number.isNaN(calculated) || Number.isNaN(changed)) return false;
  return changed > calculated;
}
