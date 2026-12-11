// Rules for moving a working person to another company from a date (CLAUDE.md section 56). No imports, so they can be unit tested alone.
// This is different from "Change company" (company-correction-rules.ts), which fixes a company entered by mistake and moves the whole history.

/** A transfer takes effect on the first day of a month, so that no month is split between two companies. */
export function effectiveDateProblem(effective: string, joined: string | null): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective)) return "Choose the date the transfer takes effect.";
  if (!effective.endsWith("-01")) return "The transfer must take effect on the 1st of a month, so that no month is split between two companies.";
  if (joined && effective <= joined.slice(0, 10)) return "The transfer date must be after the day the person joined.";
  return null;
}

/** The next free staff code in a company's own style: the commonest prefix, the highest number after it plus one, same zero padding. */
export function suggestNextCode(codes: string[], taken: Set<string> = new Set()): string {
  const parsed = codes.map(code => /^(.*?)(\d+)$/.exec(code.trim())).filter((match): match is RegExpExecArray => Boolean(match));
  if (!parsed.length) return "";
  const count = new Map<string, number>();
  for (const match of parsed) count.set(match[1], (count.get(match[1]) || 0) + 1);
  const prefix = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const same = parsed.filter(match => match[1] === prefix);
  const width = Math.max(...same.map(match => match[2].length));
  let next = Math.max(...same.map(match => Number(match[2]))) + 1;
  const make = (n: number) => `${prefix}${String(n).padStart(width, "0")}`;
  while (taken.has(make(next).toLowerCase())) next++;
  return make(next);
}

export const validStaffCode = (code: string) => /^[A-Za-z0-9][A-Za-z0-9._/-]{0,29}$/.test(code);

/** Months a transfer would touch, as plain sentences about anything that stops it. */
export function transferBlockers(input: { results: { company: string; month: string }[]; inputs: { company: string; month: string }[]; attendanceMonths: { company: string; month: string; status: string }[] }): string[] {
  const out: string[] = [];
  for (const row of input.results) out.push(`${row.month} salary has already been calculated for ${row.company}. Choose a later date, or send that month back and remove the person from it first.`);
  for (const row of input.inputs) out.push(`Salary inputs for ${row.month} are already saved for this person in ${row.company}. Clear them first.`);
  for (const row of input.attendanceMonths) if (row.status !== "open") out.push(`Attendance for ${row.month} is ${row.status === "review" ? "under checking" : "locked"} for ${row.company}.`);
  return out;
}
