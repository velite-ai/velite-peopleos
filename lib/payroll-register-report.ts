/*
 * The salary register of one salary month, with every part of the pay shown: the month at a glance (days, Sundays, holidays, working days, the paid-days table),
 * a days table (present, Sundays, holidays, paid leave, days cut, total days paid) and a pay table (monthly salary, earned salary, overtime, gross, advance, PF, ESI,
 * welfare fund, other deductions, net payable). Used on screen, for the printed / PDF register and for the Excel file. Pure: it takes the rows the screen already has.
 * Amounts are written "Rs 1,20,000" in the PDF because its font has no rupee sign; the Excel file holds plain numbers.
 */
import type { PdfBlock } from "./table-pdf";

type Line = { code?: string; amount?: number | string };
export type RegisterRow = {
  employee_code?: string | null; employee_name?: string | null; position?: string | null;
  date_joined?: string | null; last_working_date?: string | null; input_note?: string | null;
  calendar_days?: number | string | null; payable_days?: number | string | null;
  gross_earnings?: number | string | null; deductions?: number | string | null; net_pay?: number | string | null;
  calculation_trace?: {
    context?: Record<string, unknown>; lines?: Line[];
    provenance?: {
      agencySheet?: { adopted?: boolean } | null;
      paidDays?: { presentDays?: number; sundaysGranted?: number; holidaysGranted?: number; paidLeave?: number } | null;
      salaryInputs?: { extraUnpaidApplied?: number; lwwDays?: number; paidLeaveApplied?: number; noSalary?: boolean } | null;
      attendanceEmployeeSummary?: { present_days?: number | string; half_days?: number | string } | null;
    };
  } | null;
};
export type RegisterInfo = { company: string; month: string; status: string; payDate?: string | null; holidays?: string[]; tableText?: string | null; table?: { from: number; sundays: number; holidays: number }[] | null };

const num = (value: unknown) => Number(value || 0);
const rs = (value: number) => `Rs ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(value))}`;
const d = (value: unknown) => String(Math.round(num(value) * 100) / 100);
const sorted = (rows: RegisterRow[]) => [...rows].sort((a, b) => String(a.employee_name || "").localeCompare(String(b.employee_name || ""), "en", { sensitivity: "base" }));
const lineAmount = (row: RegisterRow, code: string) => num((row.calculation_trace?.lines || []).find(line => line.code === code)?.amount);

/** The parts of a person's paid days. Companies on the paid-days table have Sundays and holidays worked out; the others are paid weekly offs / holidays as marked. */
export type DayBreakup = { agency?: boolean; kind: "table" | "marked"; inMonth: number; present: number; sundays: number; holidays: number; offPaid: number; paidLeave: number; extraUnpaid: number; paid: number; notPaid: number };
export function dayBreakup(row: RegisterRow): DayBreakup {
  const inMonth = num(row.calendar_days);
  const paid = num(row.payable_days);
  const provenance = row.calculation_trace?.provenance;
  const pd = provenance?.paidDays;
  const extraUnpaid = num(provenance?.salaryInputs?.extraUnpaidApplied);
  if (pd) return { kind: "table", inMonth, present: num(pd.presentDays), sundays: num(pd.sundaysGranted), holidays: num(pd.holidaysGranted), offPaid: 0, paidLeave: num(pd.paidLeave), extraUnpaid, paid, notPaid: Math.max(0, inMonth - paid) };
  const present = num(provenance?.attendanceEmployeeSummary?.present_days);
  const paidLeave = num(provenance?.salaryInputs?.paidLeaveApplied);
  const agency = Boolean(provenance?.agencySheet?.adopted);
  return { agency, kind: "marked", inMonth, present, sundays: 0, holidays: 0, offPaid: agency ? 0 : Math.max(0, paid - present - paidLeave), paidLeave: agency ? 0 : paidLeave, extraUnpaid: agency ? 0 : extraUnpaid, paid, notPaid: Math.max(0, inMonth - paid) };
}

export type PayBreakup = { advanceTotal: number; monthly: number; earned: number; overtimeHours: number; overtimePay: number; lwwDays: number; lwwPay: number; gross: number; advance: number; pf: number; esi: number; lwf: number; otherDeductions: number; deductions: number; net: number };
export function payBreakup(row: RegisterRow): PayBreakup {
  const context = row.calculation_trace?.context || {};
  const advance = row.calculation_trace?.lines?.some(line => line.code === "ADVANCE_RECOVERY") ? lineAmount(row, "ADVANCE_RECOVERY") : num(context.ADVANCE_ADJUSTED);
  return {
    advanceTotal: Math.max(num(context.ADVANCE_BALANCE), advance),
    monthly: num(context.MONTHLY_BASIC) + num(context.MONTHLY_ALLOWANCES),
    // Earned salary is what is left of the gross after overtime, so it does not depend on what a company's rules are called.
    earned: Math.max(0, num(row.gross_earnings) - lineAmount(row, "OVERTIME_PAY") - lineAmount(row, "LWW_PAY")),
    overtimeHours: num(context.OVERTIME_HOURS), overtimePay: lineAmount(row, "OVERTIME_PAY"),
    lwwDays: lineAmount(row, "LWW_PAY") > 0 ? num(row.calculation_trace?.provenance?.salaryInputs?.lwwDays) : 0, lwwPay: lineAmount(row, "LWW_PAY"),
    gross: num(row.gross_earnings),
    advance,
    pf: num(context.PF_EMPLOYEE), esi: num(context.ESI_EMPLOYEE), lwf: num(context.LWF_EMPLOYEE),
    otherDeductions: lineAmount(row, "OTHER_DEDUCTIONS"), deductions: num(row.deductions), net: num(row.net_pay),
  };
}

export function registerTotals(rows: RegisterRow[]): PayBreakup & { people: number } {
  const total = { people: 0, advanceTotal: 0, monthly: 0, earned: 0, overtimeHours: 0, overtimePay: 0, lwwDays: 0, lwwPay: 0, gross: 0, advance: 0, pf: 0, esi: 0, lwf: 0, otherDeductions: 0, deductions: 0, net: 0 };
  for (const row of rows) { const p = payBreakup(row); total.people++; for (const key of Object.keys(p) as (keyof PayBreakup)[]) total[key] += p[key]; }
  return total;
}

/** "2026-11-01" -> "November 2026" */
export function monthTitle(value: string): string {
  const [year, month] = String(value).slice(0, 7).split("-").map(Number);
  if (!year || !month) return String(value);
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}
export const registerFileName = (info: RegisterInfo, extension: "pdf" | "csv") => `salary-register-${info.company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${String(info.month).slice(0, 7)}.${extension}`;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayText = (iso: string) => { const [year, month, day] = iso.split("-").map(Number); return `${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${day} ${MONTHS[month - 1]}`; };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The month in plain words: days, Sundays, holidays, working days and how Sundays / holidays are granted. */
export function monthFacts(info: RegisterInfo): { rows: string[][]; days: number; sundays: number; holidays: number; workingDays: number } {
  const [year, month] = String(info.month).slice(0, 7).split("-").map(Number);
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  const holidayDates = [...new Set((info.holidays || []).map(value => String(value).slice(0, 10)).filter(value => value.startsWith(prefix)))].sort();
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const sundayDays: number[] = [];
  for (let day = 1; day <= lastDay; day++) if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0) sundayDays.push(day);
  const holidayNotSunday = holidayDates.filter(value => !sundayDays.includes(Number(value.slice(8)))).length;
  const calendar = { calendarDays: lastDay, sundays: sundayDays, holidays: holidayDates, workingDays: lastDay - sundayDays.length - holidayNotSunday };
  const rows = [
    ["Days in the month", String(calendar.calendarDays)],
    ["Sundays", `${calendar.sundays.length}${calendar.sundays.length ? ` (${calendar.sundays.join(", ")} ${monthTitle(info.month).split(" ")[0]})` : ""}`],
    ["National holidays", holidayDates.length ? `${holidayDates.length} (${holidayDates.map(dayText).join(", ")})` : "None added"],
    ["Working days (days - Sundays - holidays)", String(calendar.workingDays)],
    ["How Sundays and holidays are paid", info.tableText || "Weekly offs and holidays are paid as marked in attendance"],
  ];
  return { rows, days: calendar.calendarDays, sundays: calendar.sundays.length, holidays: holidayDates.length, workingDays: calendar.workingDays };
}

/**
 * The printed / PDF register: ONE list, one row per person, big clear figures. The month at a glance sits above it in a few lines.
 * Columns for things nobody has (days cut, overtime, advance, PF, ESI, welfare fund, other deductions) are left out so the rest can be bigger.
 */
export function registerBlocks(info: RegisterInfo, rows: RegisterRow[]): PdfBlock[] {
  if (rows.some(row => dayBreakup(row).kind === "table")) return simpleRegisterBlocks(info, rows);
  const list = sorted(rows);
  const total = registerTotals(list);
  const facts = monthFacts(info);
  const days = list.map(dayBreakup);
  const pays = list.map(payBreakup);
  const marked = days.some(day => day.kind === "marked");
  const any = (pick: (day: DayBreakup, pay: PayBreakup) => number) => list.some((_, index) => pick(days[index], pays[index]) > 0);
  const showCut = any(day => day.extraUnpaid); const showOt = any((_, pay) => pay.overtimePay || pay.overtimeHours); const showAdvance = any((_, pay) => pay.advance);
  const showPf = any((_, pay) => pay.pf); const showEsi = any((_, pay) => pay.esi); const showLwf = any((_, pay) => pay.lwf); const showOther = any((_, pay) => pay.otherDeductions);

  type Col = { header: string; weight: number; align?: "left" | "right"; cell: (day: DayBreakup, pay: PayBreakup, index: number, row: RegisterRow) => string; foot?: string; bold?: boolean };
  const money = (pick: (pay: PayBreakup) => number): Pick<Col, "cell"> => ({ cell: (_d, pay) => rs(pick(pay)) });
  const cols: Col[] = [
    { header: "#", weight: 0.45, cell: (_d, _p, index) => String(index + 1) },
    { header: "Employee", weight: 4.1, cell: (_d, _p, _i, row) => `${row.employee_name || ""} (${row.employee_code || "-"})`, foot: `Total (${total.people} people)` },
    { header: "Days present", weight: 1, align: "right", cell: day => d(day.present) },
    ...(marked ? [{ header: "Weekly off / holiday", weight: 1.3, align: "right" as const, cell: (day: DayBreakup) => d(day.kind === "marked" ? day.offPaid : day.sundays + day.holidays) }]
      : [{ header: "Sundays", weight: 1, align: "right" as const, cell: (day: DayBreakup) => d(day.sundays) }, { header: "Holidays", weight: 1, align: "right" as const, cell: (day: DayBreakup) => d(day.holidays) }]),
    { header: "Paid leave", weight: 0.95, align: "right", cell: day => d(day.paidLeave) },
    ...(showCut ? [{ header: "Days cut", weight: 0.9, align: "right" as const, cell: (day: DayBreakup) => d(day.extraUnpaid) }] : []),
    { header: `Total days paid (of ${d(days[0]?.inMonth ?? facts.days)})`, weight: 1.35, align: "right", bold: true, cell: day => d(day.paid) },
    { header: "Monthly salary", weight: 1.45, align: "right", foot: rs(total.monthly), ...money(pay => pay.monthly) },
    ...(showOt ? [{ header: "Overtime", weight: 1.3, align: "right" as const, foot: rs(total.overtimePay), cell: (_d: DayBreakup, pay: PayBreakup) => rs(pay.overtimePay) }] : []),
    { header: "Gross pay", weight: 1.45, align: "right", foot: rs(total.gross), ...money(pay => pay.gross) },
    ...(showAdvance ? [{ header: "Advance deducted", weight: 1.4, align: "right" as const, foot: rs(total.advance), cell: (_d: DayBreakup, pay: PayBreakup) => rs(pay.advance) }] : []),
    ...(showPf ? [{ header: "PF", weight: 1.1, align: "right" as const, foot: rs(total.pf), cell: (_d: DayBreakup, pay: PayBreakup) => rs(pay.pf) }] : []),
    ...(showEsi ? [{ header: "ESI", weight: 1.1, align: "right" as const, foot: rs(total.esi), cell: (_d: DayBreakup, pay: PayBreakup) => rs(pay.esi) }] : []),
    ...(showLwf ? [{ header: "Welfare fund", weight: 1.1, align: "right" as const, foot: rs(total.lwf), cell: (_d: DayBreakup, pay: PayBreakup) => rs(pay.lwf) }] : []),
    ...(showOther ? [{ header: "Other deductions", weight: 1.3, align: "right" as const, foot: rs(total.otherDeductions), cell: (_d: DayBreakup, pay: PayBreakup) => rs(pay.otherDeductions) }] : []),
    { header: "Net payable", weight: 1.55, align: "right", bold: true, foot: rs(total.net), ...money(pay => pay.net) },
  ];
  const text = (label: string) => facts.rows.find(row => row[0].startsWith(label))?.[1] || "";
  const grant = text("How Sundays and holidays are paid").replaceAll("→", "=");
  return [
    { kind: "title", text: `Salary register - ${info.company} - ${monthTitle(info.month)}`, sub: `${list.length} people · Status: ${info.status.replaceAll("_", " ")}${info.payDate ? ` · Pay date ${String(info.payDate).slice(0, 10)}` : ""} · Confidential` },
    { kind: "text", text: `The month: ${facts.days} days · ${text("Sundays").replace(/^(\d+)/, "$1 Sundays")} · ${/^\d/.test(text("National holidays")) ? text("National holidays").replace(/^(\d+)/, "$1 national holidays") : "no national holidays added"} · ${facts.workingDays} working days.` },
    { kind: "text", text: `Sundays and holidays are granted by days present: ${grant}.` },
    { kind: "text", text: `Total days paid = days present + ${marked ? "weekly offs / holidays paid as marked" : "Sundays + holidays"} + paid leave${showCut ? " - days cut" : ""}. Pay = monthly salary / ${facts.days} x total days paid${showOt ? " + overtime" : ""}.` },
    { kind: "gap" },
    {
      kind: "table", size: cols.length > 12 ? 9 : 10.5, zebra: true, boldColumns: cols.map((col, index) => (col.bold ? index : -1)).filter(index => index >= 0),
      columns: cols.map(col => ({ header: col.header, weight: col.weight, align: col.align })),
      rows: list.map((row, index) => cols.map(col => col.cell(days[index], pays[index], index, row))),
      foot: cols.map(col => col.foot || ""),
    },
  ];
}

// ---- The register for companies on the paid-days table (Others 1, Velite India, Velite Sciences): twelve columns + a signature column, a boxed "month at a glance" on top ----
const inr = (value: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(value));
const dash = (value: number, show: (value: number) => string) => (value ? show(value) : "-");
const shortDate = (iso: string) => { const [, month, day] = iso.slice(0, 10).split("-").map(Number); return `${day} ${MONTHS[month - 1]}`; };

/** What to print in the Remarks column: how the paid days are made up, then anything unusual (joined, left, no salary, a note typed in Salary inputs). */
export function remarkFor(row: RegisterRow, month: string): string {
  const b = dayBreakup(row);
  const parts = [d(b.present)];
  if (b.sundays) parts.push(`+ ${d(b.sundays)} Sun`);
  if (b.holidays) parts.push(`+ ${d(b.holidays)} Hol`);
  if (b.paidLeave) parts.push(`+ ${d(b.paidLeave)} paid leave`);
  if (b.extraUnpaid) parts.push(`- ${d(b.extraUnpaid)} cut`);
  const out = [b.agency ? `${d(b.paid)} days as per agency sheet` : parts.length === 1 ? `${parts[0]} present` : `${parts.join(" ")} = ${d(b.paid)}`];
  const lww = payBreakup(row); if (lww.lwwPay > 0) out.push(`LWW ${d(lww.lwwDays)} day${lww.lwwDays === 1 ? "" : "s"}`);
  const prefix = String(month).slice(0, 7);
  if (row.date_joined && String(row.date_joined).startsWith(prefix)) out.push(`Joined ${shortDate(String(row.date_joined))}`);
  if (row.last_working_date && String(row.last_working_date).startsWith(prefix)) out.push(`Left ${shortDate(String(row.last_working_date))}`);
  if (row.calculation_trace?.provenance?.salaryInputs?.noSalary) out.push("No salary");
  const pay = payBreakup(row); const left = Math.round((pay.advanceTotal - pay.advance) * 100) / 100;
  if (pay.advanceTotal > 0 && left > 0) out.push(`Advance left ${inr(left)}`);
  if (row.input_note && row.input_note.trim()) out.push(row.input_note.trim());
  return out.join(" · ");
}

/** "7 to 12.5" for each row of the paid-days table; the last row is "21 and above". */
export function bandLabels(table: { from: number }[]): string[] {
  return table.map((row, index) => index === table.length - 1 ? `${d(row.from)} and above` : `${d(row.from)} to ${d(table[index + 1].from - 0.5)}`);
}

export function simpleRegisterBlocks(info: RegisterInfo, rows: RegisterRow[]): PdfBlock[] {
  const list = sorted(rows);
  const total = registerTotals(list);
  const facts = monthFacts(info);
  const cell = (label: string) => facts.rows.find(row => row[0].startsWith(label))?.[1] || "";
  const blocks: PdfBlock[] = [
    { kind: "title", text: `Salary register - ${info.company} - ${monthTitle(info.month)}`, sub: `${list.length} people · Status: ${info.status.replaceAll("_", " ")}${info.payDate ? ` · Pay date ${String(info.payDate).slice(0, 10)}` : ""} · All amounts in Rs · Confidential` },
    { kind: "heading", text: "Month at a glance" },
    { kind: "table", size: 9.5, columns: [{ header: "Days in month", weight: 1.2 }, { header: "Sundays", weight: 3 }, { header: "National holidays", weight: 3 }, { header: "Working days", weight: 1.2 }], rows: [[String(facts.days), cell("Sundays"), cell("National holidays"), String(facts.workingDays)]], grid: true },
  ];
  if (info.table && info.table.length) {
    const labels = bandLabels(info.table);
    blocks.push({ kind: "table", size: 9.5, grid: true, columns: [{ header: "Days present", weight: 1.6 }, ...labels.map(label => ({ header: label, weight: 1, align: "right" as const }))], rows: [["Sundays paid", ...info.table.map(row => String(row.sundays))], ["Holidays paid", ...info.table.map(row => String(row.holidays))]] });
  } else blocks.push({ kind: "text", text: `Sundays and holidays are granted by days present: ${(info.tableText || "").replaceAll("→", "=")}.` });
  blocks.push(
    { kind: "text", text: `Total days paid = days present + Sundays paid + holidays paid + paid leave - days cut. Pay = monthly salary / ${facts.days} x total days paid + overtime. People paid ${total.people} · Gross ${inr(total.gross)} · Advance deducted ${inr(total.advance)} · Net payable ${inr(total.net)}.` },
    { kind: "gap" },
  );
  const days = list.map(dayBreakup); const pays = list.map(payBreakup);
  const hasLww = pays.some(pay => pay.lwwPay > 0);
  const lwwCols = hasLww ? [{ header: "LWW days", weight: 38, align: "right" as const }, { header: "LWW pay", weight: 44, align: "right" as const }] : [];
  blocks.push({
    kind: "table", size: 9.5, zebra: true, grid: true, minRowHeight: 25, boldColumns: [3, hasLww ? 12 : 10],
    // Column widths are in points (they only matter relative to each other) and are wide enough that no header word is cut in two.
    columns: [{ header: "#", weight: 20 }, { header: "Employee", weight: hasLww ? 112 : 126 }, { header: "Days present", weight: 48, align: "right" }, { header: "Total days paid", weight: 44, align: "right" }, { header: "OT hours", weight: 40, align: "right" }, { header: "OT pay", weight: 44, align: "right" }, ...lwwCols, { header: "Monthly salary", weight: 52, align: "right" }, { header: "Gross pay", weight: 52, align: "right" }, { header: "Total advance", weight: 52, align: "right" }, { header: "Advance deducted", weight: 58, align: "right" }, { header: "Net payable", weight: 56, align: "right" }, { header: "Remarks", weight: hasLww ? 96 : 110 }, { header: "Signature", weight: hasLww ? 70 : 80 }],
    rows: list.map((row, index) => [String(index + 1), `${row.employee_name || ""} (${row.employee_code || "-"})`, d(days[index].present), d(days[index].paid), dash(pays[index].overtimeHours, d), dash(pays[index].overtimePay, inr), ...(hasLww ? [dash(pays[index].lwwDays, d), dash(pays[index].lwwPay, inr)] : []), inr(pays[index].monthly), inr(pays[index].gross), dash(pays[index].advanceTotal, inr), dash(pays[index].advance, inr), inr(pays[index].net), remarkFor(row, info.month), ""]),
    foot: ["", `Total (${total.people} people)`, "", "", dash(total.overtimeHours, d), dash(total.overtimePay, inr), ...(hasLww ? [dash(total.lwwDays, d), dash(total.lwwPay, inr)] : []), inr(total.monthly), inr(total.gross), dash(total.advanceTotal, inr), dash(total.advance, inr), inr(total.net), "", ""],
  });
  return blocks;
}

// One CSV cell; values that start like a formula are made safe for Excel.
function cell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export const CSV_HEADER = ["Staff code", "Name", "Position", "Days in month", "Days present", "Sundays granted", "Holidays granted", "Weekly off / holiday paid as marked", "Paid leave", "Days cut", "Total days paid", "Days not paid", "Monthly salary", "Earned salary", "Overtime hours", "Overtime pay", "Leave with wages days", "Leave with wages pay", "Gross", "Total advance", "Advance deducted", "PF", "ESI", "Welfare fund", "Other deductions", "Total deductions", "Net payable", "Remarks"];
export function registerCsv(rows: RegisterRow[], info: { month: string } = { month: "" }): string {
  const lines = [CSV_HEADER.map(cell).join(",")];
  for (const row of sorted(rows)) {
    const b = dayBreakup(row); const p = payBreakup(row);
    lines.push([row.employee_code || "", row.employee_name || "", row.position || "", b.inMonth, b.present, b.kind === "table" ? b.sundays : "", b.kind === "table" ? b.holidays : "", b.kind === "marked" ? b.offPaid : "", b.paidLeave, b.extraUnpaid, b.paid, b.notPaid, p.monthly, p.earned, p.overtimeHours, p.overtimePay, p.lwwDays, p.lwwPay, p.gross, p.advanceTotal, p.advance, p.pf, p.esi, p.lwf, p.otherDeductions, p.deductions, p.net, b.kind === "table" ? remarkFor(row, info.month) : ""].map(cell).join(","));
  }
  const t = registerTotals(rows);
  lines.push(["", `Total (${t.people} people)`, "", "", "", "", "", "", "", "", "", "", t.monthly, t.earned, t.overtimeHours, t.overtimePay, t.lwwDays, t.lwwPay, t.gross, t.advanceTotal, t.advance, t.pf, t.esi, t.lwf, t.otherDeductions, t.deductions, t.net, ""].map(cell).join(","));
  return "﻿" + lines.join("\r\n");
}
