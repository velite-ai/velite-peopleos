import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";
import { sumBalance } from "@/lib/advance-rules";

// Running advances. GET: who owes what (needs payroll:read). POST: give a new advance (needs payroll:write for the person's company).
export async function GET(request: Request) {
  try {
    const head = new URL(request.url).searchParams.get("businessHeadId");
    const user = await requireApiUser("payroll:read", head);
    if (user instanceof Response) return user;
    const rows = await db()<{ employee_id: string; employee_code: string; name: string; company: string; status: string; balance: string; last_date: string; entries: number }[]>`
      SELECT e.id AS employee_id, e.employee_code, concat_ws(' ', e.first_name, e.last_name) AS name, b.name AS company, e.status::text AS status,
             sum(a.amount)::numeric AS balance, max(a.entry_date)::text AS last_date, count(*)::int AS entries
      FROM staff_advance_entries a JOIN employees e ON e.id = a.employee_id JOIN business_heads b ON b.id = e.business_head_id
      WHERE (${head}::uuid IS NULL OR e.business_head_id = ${head}::uuid)
      GROUP BY e.id, b.name HAVING sum(a.amount) > 0 ORDER BY lower(concat_ws(' ', e.first_name, e.last_name))`;
    return ok({ people: rows.map(row => ({ ...row, balance: Number(row.balance) })), total: sumBalance(rows.map(row => row.balance)) });
  } catch (error) { return apiError(error); }
}

const give = z.object({ employeeId: z.uuid(), amount: z.coerce.number().positive().max(100000000), entryDate: z.iso.date(), note: z.string().max(300).optional() });
export async function POST(request: Request) {
  try {
    const input = give.parse(await request.json());
    const sql = db();
    const [person] = await sql<{ business_head_id: string; status: string }[]>`SELECT business_head_id, status::text AS status FROM employees WHERE id = ${input.employeeId}::uuid`;
    if (!person) return fail("Employee not found", 404);
    const user = await requireApiUser("payroll:write", person.business_head_id);
    if (user instanceof Response) return user;
    if (input.entryDate > new Date().toISOString().slice(0, 10)) return fail("The date cannot be in the future.", 422);
    const [entry] = await sql.begin(async tx => {
      const rows = await tx`INSERT INTO staff_advance_entries (employee_id, entry_type, amount, entry_date, note, created_by) VALUES (${input.employeeId}::uuid, 'given', ${input.amount}, ${input.entryDate}::date, ${input.note?.trim() || null}, ${user.id}) RETURNING id, amount`;
      await tx`INSERT INTO audit_events (actor_user_id, action, entity_type, entity_id, business_head_id, after_data, reason) VALUES (${user.id}, 'advance.given', 'employee', ${input.employeeId}::uuid, ${person.business_head_id}, ${JSON.stringify({ amount: input.amount, entryDate: input.entryDate })}::jsonb, ${input.note?.trim() || "Advance given"})`;
      return rows;
    });
    return ok(entry);
  } catch (error) { return apiError(error); }
}
