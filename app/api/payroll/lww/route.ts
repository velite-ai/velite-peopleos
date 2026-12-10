import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";
import { financialYearMonths, lwwRecord, type LwwEntry } from "@/lib/payroll-input-rules";

// Leave with Wages given in one financial year (April to March), per person and month. Read-only; needs payroll:read for the company.
// Counted: months that have been calculated (review, approved, locked, paid), from the days typed in Salary inputs and the LWW pay line of the calculation.
const query = z.object({ businessHeadId: z.uuid(), fy: z.coerce.number().int().min(2020).max(2100) });

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const parsed = query.safeParse({ businessHeadId: params.get("businessHeadId"), fy: params.get("fy") });
    if (!parsed.success) return fail("Choose one company and a financial year.", 422);
    const { businessHeadId, fy } = parsed.data;
    const user = await requireApiUser("payroll:read", businessHeadId);
    if (user instanceof Response) return user;
    const months = financialYearMonths(fy);
    const from = `${months[0]}-01`; const to = `${months[11]}-01`;
    const sql = db();
    const [head] = await sql<{ name: string }[]>`SELECT name FROM business_heads WHERE id=${businessHeadId}::uuid`;
    if (!head) return fail("Company not found", 404);
    const rows = await sql<{ employee_id: string; code: string; name: string; month: string; days: string; amount: string | null; status: string }[]>`
      SELECT i.employee_id, e.employee_code AS code, concat_ws(' ', e.first_name, e.last_name) AS name, to_char(p.period_month,'YYYY-MM') AS month, i.lww_days AS days, p.status::text AS status,
        (SELECT (l->>'amount')::numeric FROM payroll_results r, jsonb_array_elements(coalesce(r.calculation_trace->'lines','[]'::jsonb)) l WHERE r.payroll_period_id=p.id AND r.employee_id=i.employee_id AND l->>'code'='LWW_PAY' LIMIT 1) AS amount
      FROM payroll_inputs i JOIN payroll_periods p ON p.id=i.payroll_period_id JOIN employees e ON e.id=i.employee_id
      WHERE p.business_head_id=${businessHeadId}::uuid AND p.period_month>=${from}::date AND p.period_month<=${to}::date AND i.lww_days>0 AND p.status IN ('review','approved','locked','paid')
      ORDER BY e.first_name, e.last_name, p.period_month`;
    const entries: LwwEntry[] = rows.map(row => ({ employeeId: row.employee_id, code: row.code, name: row.name, month: row.month, days: Number(row.days), amount: Number(row.amount || 0), status: row.status }));
    return ok({ company: head.name, fy, label: `${fy}-${String(fy + 1).slice(2)}`, ...lwwRecord(entries, fy) });
  } catch (error) { return apiError(error); }
}
