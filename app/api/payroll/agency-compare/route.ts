import { createHash } from "node:crypto";
import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";
import { applyAgencySheet } from "@/lib/agency-apply";
import { checkAgencySheet, compareAgency, parseAgencySheet, SKIP } from "@/lib/agency-sheet-rules.mjs";
import { extractPdfText, textWidth } from "@/lib/pdf-text.mjs";

// The outsourced agency's salary + wages register (PDF) for one salary month (CLAUDE.md sections 54 and 55).
//   POST (multipart: payrollPeriodId, file, optional links = JSON {sheetCode: staffCode}, optional attach=1): compare the sheet with the calculation.
//        Nothing is kept unless attach=1; then the figures read from the sheet (not the file) are attached to the month and approving sets every saved salary to them.
//   GET ?payrollPeriodId=: the attached sheet compared with the month's current calculation.      DELETE ?payrollPeriodId=: detach it (before approval).
const MAX_BYTES = 8 * 1024 * 1024;
const idSchema = z.uuid();
const EDITABLE = ["open", "inputs_pending", "validating", "calculated", "review"];
type Sql = ReturnType<typeof db>;

async function loadPeriod(sql: Sql, id: string) {
  const [period] = await sql<{ id: string; business_head_id: string; period_month: string; status: string; company: string }[]>`SELECT p.id, p.business_head_id, p.period_month::text AS period_month, p.status::text AS status, b.name AS company FROM payroll_periods p JOIN business_heads b ON b.id=p.business_head_id WHERE p.id=${id}::uuid`;
  return period;
}
async function loadAppRows(sql: Sql, periodId: string) {
  const results = await sql<{ code: string; name: string; days: string; gross: string; deductions: string; net: string; pf: string | null; esi: string | null; lwf: string | null; advance: string | null; adopted: boolean }[]>`
    SELECT e.employee_code AS code, concat_ws(' ', e.first_name, e.last_name) AS name, r.payable_days AS days, r.gross_earnings AS gross, r.deductions, r.net_pay AS net,
      r.calculation_trace->'context'->>'PF_EMPLOYEE' AS pf, r.calculation_trace->'context'->>'ESI_EMPLOYEE' AS esi, r.calculation_trace->'context'->>'LWF_EMPLOYEE' AS lwf, r.calculation_trace->'context'->>'ADVANCE_ADJUSTED' AS advance,
      coalesce((r.calculation_trace->'provenance'->'agencySheet'->>'adopted')::boolean, false) AS adopted
    FROM payroll_results r JOIN employees e ON e.id=r.employee_id WHERE r.payroll_period_id=${periodId}::uuid ORDER BY e.employee_code`;
  return results.map(row => ({ code: row.code, name: row.name, days: Number(row.days), gross: Number(row.gross), deductions: Number(row.deductions), net: Number(row.net), pf: Number(row.pf || 0), esi: Number(row.esi || 0), lwf: Number(row.lwf || 0), advance: Number(row.advance || 0) }));
}

// Links remembered for this company: sheet code -> the staff code in the app (only people who are in this month's results are used).
async function rememberedLinks(sql: Sql, businessHeadId: string): Promise<Record<string, string>> {
  const rows = await sql<{ sheet_code: string; code: string }[]>`SELECT l.sheet_code, e.employee_code AS code FROM agency_sheet_links l JOIN employees e ON e.id=l.employee_id WHERE l.business_head_id=${businessHeadId}::uuid`;
  return Object.fromEntries(rows.map(row => [row.sheet_code, row.code]));
}

export async function POST(request: Request) {
  try {
    const form = await request.formData().catch(() => null);
    const periodId = idSchema.safeParse(form?.get("payrollPeriodId"));
    const file = form?.get("file");
    if (!periodId.success || !(file instanceof File)) return fail("Choose the salary month and the agency's PDF file.", 422);
    if (file.size > MAX_BYTES) return fail("That file is too large (8 MB at most).", 422);
    const attach = form?.get("attach") === "1";
    let links: Record<string, string> = {};
    try { const raw = form?.get("links"); if (typeof raw === "string" && raw) links = z.record(z.string().max(40), z.string().max(40)).parse(JSON.parse(raw)); } catch { return fail("The links between the sheet and the staff could not be read.", 422); }
    const sql = db();
    const period = await loadPeriod(sql, periodId.data);
    if (!period) return fail("Salary month not found", 404);
    const user = await requireApiUser(attach ? "payroll:write" : "payroll:read", period.business_head_id);
    if (user instanceof Response) return user;
    if (attach && !EDITABLE.includes(period.status)) return fail(`The sheet cannot be attached while the month is ${period.status.replaceAll("_", " ")}. Send the month back first.`, 409);

    const bytes = Buffer.from(await file.arrayBuffer());
    let parsed;
    try { parsed = parseAgencySheet(extractPdfText(bytes), textWidth); }
    catch (error) { return fail(`This file could not be read: ${(error as Error).message}`, 422); }
    const issues: string[] = checkAgencySheet(parsed);
    const appRows = await loadAppRows(sql, period.id);
    if (!appRows.length) return fail("This salary month has not been calculated yet. Calculate it first, then compare.", 409);
    const effectiveLinks = { ...(await rememberedLinks(sql, period.business_head_id)), ...links };
    const comparison = compareAgency(parsed.rows, appRows, effectiveLinks);
    const matched = comparison.summary.same + comparison.summary.different;
    const counted = parsed.rows.length - comparison.summary.skipped;
    if (counted > 0 && matched < counted / 2) issues.push(`Only ${matched} of the ${counted} people on the sheet match this company's staff. Is this the right company and month?`);
    let attached = false; let applied: Awaited<ReturnType<typeof applyAgencySheet>> = null;
    if (attach) {
      if (issues.length) return fail(`The sheet cannot be attached until this is sorted out: ${issues[0]}`, 409);
      await sql`INSERT INTO payroll_agency_sheets (payroll_period_id,file_name,file_sha256,rows,links,summary,uploaded_by,uploaded_at)
                VALUES (${period.id}::uuid,${file.name.slice(0, 200)},${createHash("sha256").update(bytes).digest("hex")},${JSON.stringify(parsed.rows)}::jsonb,${JSON.stringify(effectiveLinks)}::jsonb,${JSON.stringify(comparison.summary)}::jsonb,${user.id}::uuid,now())
                ON CONFLICT (payroll_period_id) DO UPDATE SET file_name=EXCLUDED.file_name,file_sha256=EXCLUDED.file_sha256,rows=EXCLUDED.rows,links=EXCLUDED.links,summary=EXCLUDED.summary,uploaded_by=EXCLUDED.uploaded_by,uploaded_at=now()`;
      // remember the links the user chose (not "leave out", which is only for this month) so next month they are found by themselves
      for (const [sheetCode, staffCode] of Object.entries(links)) {
        if (staffCode === SKIP) continue;
        const [employee] = await sql<{ id: string }[]>`SELECT id FROM employees WHERE business_head_id=${period.business_head_id}::uuid AND employee_code=${staffCode}`;
        if (employee) await sql`INSERT INTO agency_sheet_links (business_head_id,sheet_code,employee_id,created_by,updated_at) VALUES (${period.business_head_id}::uuid,${sheetCode},${employee.id}::uuid,${user.id}::uuid,now()) ON CONFLICT (business_head_id,sheet_code) DO UPDATE SET employee_id=EXCLUDED.employee_id,created_by=EXCLUDED.created_by,updated_at=now()`;
      }
      await sql`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,after_data,reason) VALUES (${user.id}::uuid,'payroll.agency_sheet_attached','payroll_period',${period.id}::uuid,${period.business_head_id}::uuid,${JSON.stringify({ file: file.name, people: parsed.rows.length, links: effectiveLinks, summary: comparison.summary })}::jsonb,'Agency sheet attached to the salary month')`;
      applied = await sql.begin(tx => applyAgencySheet(tx, period.id, user.id)).catch(() => null);
      attached = true;
    }
    return ok({ company: period.company, month: period.period_month.slice(0, 7), periodStatus: period.status, issues, printed: parsed.printed, attached, applied: applied && "done" in applied ? applied.done : null, fileName: file.name, links: effectiveLinks, ...comparison });
  } catch (error) { return apiError(error); }
}

export async function GET(request: Request) {
  try {
    const id = idSchema.safeParse(new URL(request.url).searchParams.get("payrollPeriodId"));
    if (!id.success) return fail("Choose the salary month.", 422);
    const sql = db();
    const period = await loadPeriod(sql, id.data);
    if (!period) return fail("Salary month not found", 404);
    const user = await requireApiUser("payroll:read", period.business_head_id);
    if (user instanceof Response) return user;
    const [sheet] = await sql<{ file_name: string; rows: Parameters<typeof compareAgency>[0]; links: Record<string, string>; uploaded_at: string }[]>`SELECT file_name, rows, links, uploaded_at::text AS uploaded_at FROM payroll_agency_sheets WHERE payroll_period_id=${period.id}::uuid`;
    if (!sheet) return ok({ attached: false });
    const comparison = compareAgency(sheet.rows, await loadAppRows(sql, period.id), sheet.links || {});
    return ok({ attached: true, fileName: sheet.file_name, uploadedAt: sheet.uploaded_at, periodStatus: period.status, issues: [], ...comparison });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: Request) {
  try {
    const id = idSchema.safeParse(new URL(request.url).searchParams.get("payrollPeriodId"));
    if (!id.success) return fail("Choose the salary month.", 422);
    const sql = db();
    const period = await loadPeriod(sql, id.data);
    if (!period) return fail("Salary month not found", 404);
    const user = await requireApiUser("payroll:write", period.business_head_id);
    if (user instanceof Response) return user;
    if (!EDITABLE.includes(period.status)) return fail("The sheet cannot be removed once the month is approved. Send the month back first.", 409);
    await sql`DELETE FROM payroll_agency_sheets WHERE payroll_period_id=${period.id}::uuid`;
    await sql`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,reason) VALUES (${user.id}::uuid,'payroll.agency_sheet_removed','payroll_period',${period.id}::uuid,${period.business_head_id}::uuid,'Agency sheet removed from the salary month')`;
    return ok({ removed: true });
  } catch (error) { return apiError(error); }
}
