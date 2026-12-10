import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";
import { checkAgencySheet, compareAgency, parseAgencySheet } from "@/lib/agency-sheet-rules.mjs";
import { extractPdfText, textWidth } from "@/lib/pdf-text.mjs";

// Compares the outsourced agency's salary + wages register (PDF) with this salary month's calculation, person by person.
// Read-only: the file is read in memory, nothing is saved and no pay is changed. The sheet stays the final authority (CLAUDE.md section 54).
const MAX_BYTES = 8 * 1024 * 1024;
const idSchema = z.uuid();

export async function POST(request: Request) {
  try {
    const form = await request.formData().catch(() => null);
    const periodId = idSchema.safeParse(form?.get("payrollPeriodId"));
    const file = form?.get("file");
    if (!periodId.success || !(file instanceof File)) return fail("Choose the salary month and the agency's PDF file.", 422);
    if (file.size > MAX_BYTES) return fail("That file is too large (8 MB at most).", 422);
    const sql = db();
    const [period] = await sql<{ id: string; business_head_id: string; period_month: string; status: string; company: string }[]>`SELECT p.id, p.business_head_id, p.period_month::text AS period_month, p.status::text AS status, b.name AS company FROM payroll_periods p JOIN business_heads b ON b.id=p.business_head_id WHERE p.id=${periodId.data}::uuid`;
    if (!period) return fail("Salary month not found", 404);
    const user = await requireApiUser("payroll:read", period.business_head_id);
    if (user instanceof Response) return user;

    const bytes = Buffer.from(await file.arrayBuffer());
    let parsed;
    try { parsed = parseAgencySheet(extractPdfText(bytes), textWidth); }
    catch (error) { return fail(`This file could not be read: ${(error as Error).message}`, 422); }
    const issues: string[] = checkAgencySheet(parsed);

    const results = await sql<{ code: string; name: string; days: string; gross: string; deductions: string; net: string; pf: string | null; esi: string | null; lwf: string | null; advance: string | null }[]>`
      SELECT e.employee_code AS code, concat_ws(' ', e.first_name, e.last_name) AS name, r.payable_days AS days, r.gross_earnings AS gross, r.deductions, r.net_pay AS net,
        r.calculation_trace->'context'->>'PF_EMPLOYEE' AS pf, r.calculation_trace->'context'->>'ESI_EMPLOYEE' AS esi, r.calculation_trace->'context'->>'LWF_EMPLOYEE' AS lwf, r.calculation_trace->'context'->>'ADVANCE_ADJUSTED' AS advance
      FROM payroll_results r JOIN employees e ON e.id=r.employee_id WHERE r.payroll_period_id=${period.id}::uuid ORDER BY e.employee_code`;
    if (!results.length) return fail("This salary month has not been calculated yet. Calculate it first, then compare.", 409);
    const appRows = results.map(row => ({ code: row.code, name: row.name, days: Number(row.days), gross: Number(row.gross), deductions: Number(row.deductions), net: Number(row.net), pf: Number(row.pf || 0), esi: Number(row.esi || 0), lwf: Number(row.lwf || 0), advance: Number(row.advance || 0) }));
    const comparison = compareAgency(parsed.rows, appRows);
    const matched = comparison.summary.same + comparison.summary.different;
    if (parsed.rows.length && matched < parsed.rows.length / 2) issues.push(`Only ${matched} of the ${parsed.rows.length} people on the sheet match this company's staff. Is this the right company and month?`);
    return ok({ company: period.company, month: period.period_month.slice(0, 7), periodStatus: period.status, issues, printed: parsed.printed, ...comparison });
  } catch (error) { return apiError(error); }
}
