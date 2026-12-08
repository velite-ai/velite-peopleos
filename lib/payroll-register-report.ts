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
  calendar_days?: number | string | null; payable_days?: number | string | null;
  gross_earnings?: number | string | null; deductions?: number | string | null; net_pay?: number | string | null;
  calculation_trace?: {
    context?: Record<string, unknown>; lines?: Line[];
    provenance?: {
      paidDays?: { presentDays?: number; sundaysGranted?: number; holidaysGranted?: number; paidLeave?: number } | null;
      salaryInputs?: { extraUnpaidApplied?: number; paidLeaveApplied?: number } | null;
      attendanceEmployeeSummary?: { present_days?: number | string; half_days?: number | string } | null;
    };
  } | null;
};
export type RegisterInfo = { company: string; month: string; status: string; payDate?: string | null; holidays?: string[]; tableText?: string | null };

const num = (value: unknown) => Number(value || 0);
const rs = (value: number) => `Rs ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(value))}`;
const d = (value: unknown) => String(Math.round(num(value) * 100) / 100);
const sorted = (rows: RegisterRow[]) => [...rows].sort((a, b) => String(a.employee_name || "").localeCompare(String(b.employee_name || ""), "en", { sensitivity: "base" }));
const lineAmount = (row: RegisterRow, code: string) => num((row.calculation_trace?.lines || []).find(line => line.code === code)?.amount);

/** The parts of a person's paid days. Companies on the paid-days table have Sundays and holidays worked out; the others are paid weekly offs / holidays as marked. */
export type DayBreakup = { kind: "table" | "marked"; inMonth: number; present: number; sundays: number; holidays: number; offPaid: number; paidLeave: number; extraUnpaid: number; paid: number; notPaid: number };
export function dayBreakup(row: RegisterRow): DayBreakup {
  const inMonth = num(row.calendar_days);
  const paid = num(row.payable_days);
  const provenance = row.calculation_trace?.provenance;
  const pd = provenance?.paidDays;
  const extraUnpaid = num(provenance?.salaryInputs?.extraUnpaidApplied);
  if (pd) return { kind: "table", inMonth, present: num(pd.presentDays), sundays: num(pd.sundaysGranted), holidays: num(pd.holidaysGranted), offPaid: 0, paidLeave: num(pd.paidLeave), extraUnpaid, paid, notPaid: Math.max(0, inMonth - paid) };
  const present = num(provenance?.attendanceEmployeeSummary?.present_days);
  const paidLeave = num(provenance?.salaryInputs?.paidLeaveApplied);
  return { kind: "marked", inMonth, present, sundays: 0, holidays: 0, offPaid: Math.max(0, paid - present - paidLeave), paidLeave, extraUnpaid, paid, notPaid: Math.max(0, inMonth - paid) };
}

export type PayBreakup = { monthly: number; earned: number; overtimeHours: number; overtimePay: number; gross: number; advance: number; pf: number; esi: number; lwf: number; otherDeductions: number; deductions: number; net: number };
export function payBreakup(row: RegisterRow): PayBreakup {
  const context = row.calculation_trace?.context || {};
  return {
    monthly: num(context.MONTHLY_BASIC) + num(context.MONTHLY_ALLOWANCES),
    // Earned salary is what is left of the gross after overtime, so it does not depend on what a company's rules are called.
    earned: Math.max(0, num(row.gross_earnings) - lineAmount(row, "OVERTIME_PAY")),
    overtimeHours: num(context.OVERTIME_HOURS), overtimePay: lineAmount(row, "OVERTIME_PAY"),
    gross: num(row.gross_earnings),
    advance: row.calculation_trace?.lines?.some(line => line.code === "ADVANCE_RECOVERY") ? lineAmount(row, "ADVANCE_RECOVERY") : num(context.ADVANCE_ADJUSTED),
    pf: num(context.PF_EMPLOYEE), esi: num(context.ESI_EMPLOYEE), lwf: num(context.LWF_EMPLOYEE),
    otherDeductions: lineAmount(row, "OTHER_DEDUCTIONS"), deductions: num(row.deductions), net: num(row.net_pay),
  };
}

export function registerTotals(rows: RegisterRow[]): PayBreakup & { people: number } {
  const total = { people: 0, monthly: 0, earned: 0, overtimeHours: 0, overtimePay: 0, gross: 0, advance: 0, pf: 0, esi: 0, lwf: 0, otherDeductions: 0, deductions: 0, net: 0 };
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

export function registerBlocks(info: RegisterInfo, rows: RegisterRow[]): PdfBlock[] {
  const list = sorted(rows);
  const total = registerTotals(list);
  const marked = list.some(row => dayBreakup(row).kind === "marked");
  const facts = monthFacts(info);
  const name = (row: RegisterRow) => `${row.employee_name || ""} (${row.employee_code || "-"})`;
  const dayColumns = [{ header: "#", weight: 0.5 }, { header: "Employee", weight: 4 }, { header: "Days in month", weight: 1.2, align: "right" as const }, { header: "Days present", weight: 1.2, align: "right" as const }, ...(marked ? [{ header: "Weekly off / holiday", weight: 1.5, align: "right" as const }] : [{ header: "Sundays granted", weight: 1.3, align: "right" as const }, { header: "Holidays granted", weight: 1.3, align: "right" as const }]), { header: "Paid leave", weight: 1.1, align: "right" as const }, { header: "Days cut", weight: 1, align: "right" as const }, { header: "Total days paid", weight: 1.3, align: "right" as const }, { header: "Days not paid", weight: 1.2, align: "right" as const }];
  return [
    { kind: "title", text: `Salary register - ${info.company} - ${monthTitle(info.month)}`, sub: `${list.length} people · Status: ${info.status.replaceAll("_", " ")}${info.payDate ? ` · Pay date ${String(info.payDate).slice(0, 10)}` : ""} · Confidential` },
    { kind: "heading", text: "The month at a glance" },
    { kind: "table", columns: [{ header: "Item", weight: 3 }, { header: "Details", weight: 9 }], rows: [...facts.rows.map(([label, value]) => [label, value.replaceAll("→", "=")]), ["People paid", `${total.people} · take-home total ${rs(total.net)}`]] },
    { kind: "heading", text: "1. Days: how each person's paid days are made up" },
    { kind: "text", text: `Total days paid = days present + ${marked ? "weekly offs / holidays paid as marked" : "Sundays granted + holidays granted"} + paid leave - days cut. Days not paid = days in month - total days paid (absent days, and days before joining or after leaving).` },
    {
      kind: "table", columns: dayColumns,
      rows: list.map((row, index) => { const b = dayBreakup(row); return ["" + (index + 1), name(row), d(b.inMonth), d(b.present), ...(marked ? [d(b.kind === "marked" ? b.offPaid : b.sundays + b.holidays)] : [d(b.sundays), d(b.holidays)]), d(b.paidLeave), d(b.extraUnpaid), d(b.paid), d(b.notPaid)]; }),
    },
    { kind: "heading", text: "2. Pay: from salary rate to net payable" },
    { kind: "text", text: "Earned salary = monthly salary / days in month x total days paid. OT = overtime. Gross = earned salary + overtime pay. Net payable = gross - deductions." },
    {
      kind: "table",
      columns: [{ header: "#", weight: 0.5 }, { header: "Employee", weight: 3.1 }, { header: "Monthly salary", weight: 1.3, align: "right" }, { header: "Earned salary", weight: 1.3, align: "right" }, { header: "OT hours", weight: 1, align: "right" }, { header: "OT pay", weight: 1.1, align: "right" }, { header: "Gross", weight: 1.3, align: "right" }, { header: "Advance deducted", weight: 1.3, align: "right" }, { header: "PF", weight: 1, align: "right" }, { header: "ESI", weight: 0.9, align: "right" }, { header: "Welfare fund", weight: 1.1, align: "right" }, { header: "Other deducts", weight: 1.3, align: "right" }, { header: "Total deducts", weight: 1.3, align: "right" }, { header: "Net payable", weight: 1.4, align: "right" }],
      rows: list.map((row, index) => { const p = payBreakup(row); return ["" + (index + 1), name(row), rs(p.monthly), rs(p.earned), d(p.overtimeHours), rs(p.overtimePay), rs(p.gross), rs(p.advance), rs(p.pf), rs(p.esi), rs(p.lwf), rs(p.otherDeductions), rs(p.deductions), rs(p.net)]; }),
      foot: ["", `Total (${total.people} people)`, rs(total.monthly), rs(total.earned), d(total.overtimeHours), rs(total.overtimePay), rs(total.gross), rs(total.advance), rs(total.pf), rs(total.esi), rs(total.lwf), rs(total.otherDeductions), rs(total.deductions), rs(total.net)],
    },
  ];
}

// One CSV cell; values that start like a formula are made safe for Excel.
function cell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export const CSV_HEADER = ["Staff code", "Name", "Position", "Days in month", "Days present", "Sundays granted", "Holidays granted", "Weekly off / holiday paid as marked", "Paid leave", "Days cut", "Total days paid", "Days not paid", "Monthly salary", "Earned salary", "Overtime hours", "Overtime pay", "Gross", "Advance deducted", "PF", "ESI", "Welfare fund", "Other deductions", "Total deductions", "Net payable"];
export function registerCsv(rows: RegisterRow[]): string {
  const lines = [CSV_HEADER.map(cell).join(",")];
  for (const row of sorted(rows)) {
    const b = dayBreakup(row); const p = payBreakup(row);
    lines.push([row.employee_code || "", row.employee_name || "", row.position || "", b.inMonth, b.present, b.kind === "table" ? b.sundays : "", b.kind === "table" ? b.holidays : "", b.kind === "marked" ? b.offPaid : "", b.paidLeave, b.extraUnpaid, b.paid, b.notPaid, p.monthly, p.earned, p.overtimeHours, p.overtimePay, p.gross, p.advance, p.pf, p.esi, p.lwf, p.otherDeductions, p.deductions, p.net].map(cell).join(","));
  }
  const t = registerTotals(rows);
  lines.push(["", `Total (${t.people} people)`, "", "", "", "", "", "", "", "", "", "", t.monthly, t.earned, t.overtimeHours, t.overtimePay, t.gross, t.advance, t.pf, t.esi, t.lwf, t.otherDeductions, t.deductions, t.net].map(cell).join(","));
  return "﻿" + lines.join("\r\n");
}
