import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";

// One person's advance history, newest first, with the running balance after each movement.
export async function GET(_request: Request, { params }: { params: Promise<{ employeeId: string }> }) {
  try {
    const { employeeId } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(employeeId)) return fail("Employee not found", 404);
    const sql = db();
    const [person] = await sql<{ business_head_id: string; name: string; employee_code: string }[]>`SELECT business_head_id, concat_ws(' ', first_name, last_name) AS name, employee_code FROM employees WHERE id = ${employeeId}::uuid`;
    if (!person) return fail("Employee not found", 404);
    const user = await requireApiUser("payroll:read", person.business_head_id);
    if (user instanceof Response) return user;
    const rows = await sql<{ id: string; entry_type: string; amount: string; entry_date: string; note: string | null; source_ref: string | null; by_name: string | null; period_month: string | null }[]>`
      SELECT a.id, a.entry_type, a.amount::text, a.entry_date::text, a.note, a.source_ref, u.full_name AS by_name, p.period_month::text AS period_month
      FROM staff_advance_entries a LEFT JOIN users u ON u.id = a.created_by LEFT JOIN payroll_periods p ON p.id = a.payroll_period_id
      WHERE a.employee_id = ${employeeId}::uuid ORDER BY a.entry_date, a.created_at`;
    let running = 0;
    const entries = rows.map(row => { running = Math.round((running + Number(row.amount)) * 100) / 100; return { ...row, amount: Number(row.amount), balanceAfter: running }; }).reverse();
    return ok({ person: { name: person.name, code: person.employee_code }, balance: running, entries });
  } catch (error) { return apiError(error); }
}
