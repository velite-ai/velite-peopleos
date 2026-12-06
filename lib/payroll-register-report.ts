/*
 * The printed / PDF / Excel version of one salary month's employee payroll register. Pure: it takes the rows the screen already shows.
 * Amounts are written "Rs 1,20,000" in the PDF because its font has no rupee sign; the Excel file holds plain numbers.
 */
import type { PdfBlock } from "./table-pdf";

export type RegisterRow = {
  employee_code?: string | null; employee_name?: string | null; position?: string | null;
  calendar_days?: number | string | null; payable_days?: number | string | null;
  gross_earnings?: number | string | null; deductions?: number | string | null; net_pay?: number | string | null;
  calculation_trace?: { context?: Record<string, unknown> } | null;
};
export type RegisterInfo = { company: string; month: string; status: string; payDate?: string | null };

const num = (value: unknown) => Number(value || 0);
const rs = (value: number) => `Rs ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(value))}`;
const days = (value: unknown) => String(Math.round(num(value) * 100) / 100);
const sorted = (rows: RegisterRow[]) => [...rows].sort((a, b) => String(a.employee_name || "").localeCompare(String(b.employee_name || ""), "en", { sensitivity: "base" }));

type Figures = { gross: number; pf: number; esi: number; lwf: number; advance: number; deductions: number; net: number };
function figures(row: RegisterRow): Figures {
  const context = row.calculation_trace?.context || {};
  return { gross: num(row.gross_earnings), pf: num(context.PF_EMPLOYEE), esi: num(context.ESI_EMPLOYEE), lwf: num(context.LWF_EMPLOYEE), advance: num(context.ADVANCE_ADJUSTED), deductions: num(row.deductions), net: num(row.net_pay) };
}
export function registerTotals(rows: RegisterRow[]): Figures & { people: number } {
  return rows.reduce<Figures & { people: number }>((total, row) => { const f = figures(row); return { people: total.people + 1, gross: total.gross + f.gross, pf: total.pf + f.pf, esi: total.esi + f.esi, lwf: total.lwf + f.lwf, advance: total.advance + f.advance, deductions: total.deductions + f.deductions, net: total.net + f.net }; }, { people: 0, gross: 0, pf: 0, esi: 0, lwf: 0, advance: 0, deductions: 0, net: 0 });
}

/** "2026-11-01" -> "November 2026" */
export function monthTitle(value: string): string {
  const [year, month] = String(value).slice(0, 7).split("-").map(Number);
  if (!year || !month) return String(value);
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}
export const registerFileName = (info: RegisterInfo, extension: "pdf" | "csv") => `salary-register-${info.company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${String(info.month).slice(0, 7)}.${extension}`;

export function registerBlocks(info: RegisterInfo, rows: RegisterRow[]): PdfBlock[] {
  const list = sorted(rows);
  const total = registerTotals(list);
  return [
    { kind: "title", text: `Salary register - ${info.company} - ${monthTitle(info.month)}`, sub: `${list.length} people · Status: ${info.status.replaceAll("_", " ")}${info.payDate ? ` · Pay date ${String(info.payDate).slice(0, 10)}` : ""} · Confidential` },
    {
      kind: "table",
      columns: [{ header: "#", weight: 0.5 }, { header: "Employee", weight: 4 }, { header: "Days paid", weight: 1.3, align: "right" }, { header: "Gross", weight: 1.4, align: "right" }, { header: "PF", weight: 1.1, align: "right" }, { header: "ESI", weight: 1, align: "right" }, { header: "Welfare fund", weight: 1.2, align: "right" }, { header: "Advance", weight: 1.2, align: "right" }, { header: "Deductions", weight: 1.4, align: "right" }, { header: "Net payable", weight: 1.5, align: "right" }],
      rows: list.map((row, index) => { const f = figures(row); return [String(index + 1), `${row.employee_name || ""} (${row.employee_code || "-"})`, `${days(row.payable_days)} of ${days(row.calendar_days)}`, rs(f.gross), rs(f.pf), rs(f.esi), rs(f.lwf), rs(f.advance), rs(f.deductions), rs(f.net)]; }),
      foot: ["", `Total (${total.people} people)`, "", rs(total.gross), rs(total.pf), rs(total.esi), rs(total.lwf), rs(total.advance), rs(total.deductions), rs(total.net)],
    },
  ];
}

// One CSV cell; values that start like a formula are made safe for Excel.
function cell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export const CSV_HEADER = ["Staff code", "Name", "Position", "Days paid", "Days in month", "Gross", "PF", "ESI", "Welfare fund", "Advance", "Deductions", "Net payable"];
export function registerCsv(rows: RegisterRow[]): string {
  const lines = [CSV_HEADER.map(cell).join(",")];
  for (const row of sorted(rows)) { const f = figures(row); lines.push([row.employee_code || "", row.employee_name || "", row.position || "", num(row.payable_days), num(row.calendar_days), f.gross, f.pf, f.esi, f.lwf, f.advance, f.deductions, f.net].map(cell).join(",")); }
  const t = registerTotals(rows);
  lines.push(["", `Total (${t.people} people)`, "", "", "", t.gross, t.pf, t.esi, t.lwf, t.advance, t.deductions, t.net].map(cell).join(","));
  return "﻿" + lines.join("\r\n");
}
