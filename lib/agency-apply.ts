import type { TransactionSql } from "postgres";
import { adoptSheetRow, compareAgency } from "@/lib/agency-sheet-rules.mjs";

// Sets a salary month's saved results to the agency sheet attached to it (CLAUDE.md section 55). Called inside the approval transaction.
type SheetRow = { code: string; name: string; section: string; serial: number; days: number; dues: number; wages: number; earnedHra: number; earnedCa: number; earnedOa: number; esi: number; epf: number; lwf: number; advance: number; deductions: number; net: number };
type ResultRow = { id: string; code: string; name: string; payable_days: string; calendar_days: string; gross_earnings: string; deductions: string; net_pay: string; employer_cost: string; calculation_trace: Record<string, unknown> };

export type AgencyApplied = { applied: number; keptAsCalculated: { code: string; name: string }[]; netBefore: number; netAfter: number; file: string };

/** Returns the people the sheet could not be matched to (blocking) as plain sentences, or the summary of what was changed. */
export async function applyAgencySheet(tx: TransactionSql, periodId: string, appliedBy: string): Promise<{ blocked: string[] } | { done: AgencyApplied } | null> {
  const [sheet] = await tx<{ file_name: string; rows: SheetRow[]; links: Record<string, string> }[]>`SELECT file_name, rows, links FROM payroll_agency_sheets WHERE payroll_period_id=${periodId}::uuid`;
  if (!sheet) return null;
  const results = await tx<ResultRow[]>`SELECT r.id, e.employee_code AS code, concat_ws(' ', e.first_name, e.last_name) AS name, r.payable_days, r.calendar_days, r.gross_earnings, r.deductions, r.net_pay, r.employer_cost, r.calculation_trace FROM payroll_results r JOIN employees e ON e.id=r.employee_id WHERE r.payroll_period_id=${periodId}::uuid FOR UPDATE OF r`;
  const byCode = new Map(results.map(row => [row.code, row]));
  const comparison = compareAgency(sheet.rows, results.map(row => ({ code: row.code, name: row.name, net: Number(row.net_pay) })), sheet.links || {});
  const blocked = comparison.people.filter(person => person.status === "only_sheet").map(person => `${person.name} (${person.code}) is on the agency sheet but is not in this month's calculation. Link them to a staff member on the sheet screen, or remove the sheet.`);
  if (blocked.length) return { blocked };
  let applied = 0; let netBefore = 0; let netAfter = 0;
  const appliedAt = new Date().toISOString();
  for (const person of comparison.people) {
    if (person.status === "only_app" || person.status === "skipped") continue;
    const sheetRow = sheet.rows.find(row => row.code === person.code && row.name === person.name);
    const result = byCode.get(person.appCode || "");
    if (!sheetRow || !result) continue;
    const next = adoptSheetRow(result, sheetRow, { appliedAt, file: sheet.file_name });
    const before = (result.calculation_trace as { provenance?: { agencySheet?: { before?: { net?: number } } } })?.provenance?.agencySheet?.before;
    netBefore += Number(before?.net ?? result.net_pay); netAfter += next.net_pay;
    await tx`UPDATE payroll_results SET payable_days=${next.payable_days}, absent_days=${next.absent_days}, gross_earnings=${next.gross_earnings}, deductions=${next.deductions}, net_pay=${next.net_pay}, employer_cost=${next.employer_cost}, calculation_trace=${JSON.stringify(next.calculation_trace)}::jsonb WHERE id=${result.id}::uuid`;
    applied++;
  }
  const kept = comparison.people.filter(person => person.status === "only_app").map(person => ({ code: person.code, name: person.name }));
  await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,after_data,reason) VALUES (${appliedBy}::uuid,'payroll.agency_sheet_applied','payroll_period',${periodId}::uuid,${JSON.stringify({ file: sheet.file_name, applied, keptAsCalculated: kept.map(person => person.code), netBefore, netAfter })}::jsonb,'Salary set to the agency sheet on approval')`;
  return { done: { applied, keptAsCalculated: kept, netBefore, netAfter, file: sheet.file_name } };
}
