import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";

// Correct a person's balance to a figure you give, with a reason. Written as a correction entry; nothing is overwritten.
const schema = z.object({ employeeId: z.uuid(), newBalance: z.coerce.number().min(0).max(100000000), reason: z.string().min(3).max(300) });
export async function POST(request: Request) {
  try {
    const input = schema.parse(await request.json());
    const sql = db();
    const [person] = await sql<{ business_head_id: string }[]>`SELECT business_head_id FROM employees WHERE id = ${input.employeeId}::uuid`;
    if (!person) return fail("Employee not found", 404);
    const user = await requireApiUser("payroll:write", person.business_head_id);
    if (user instanceof Response) return user;
    const result = await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`advance:${input.employeeId}`}))`;
      const [now] = await tx<{ balance: string }[]>`SELECT coalesce(sum(amount), 0)::numeric AS balance FROM staff_advance_entries WHERE employee_id = ${input.employeeId}::uuid`;
      const before = Number(now.balance); const delta = Math.round((input.newBalance - before) * 100) / 100;
      if (delta === 0) return { unchanged: true, before };
      await tx`INSERT INTO staff_advance_entries (employee_id, entry_type, amount, entry_date, note, created_by) VALUES (${input.employeeId}::uuid, 'adjusted', ${delta}, current_date, ${input.reason.trim()}, ${user.id})`;
      await tx`INSERT INTO audit_events (actor_user_id, action, entity_type, entity_id, business_head_id, before_data, after_data, reason) VALUES (${user.id}, 'advance.adjusted', 'employee', ${input.employeeId}::uuid, ${person.business_head_id}, ${JSON.stringify({ balance: before })}::jsonb, ${JSON.stringify({ balance: input.newBalance })}::jsonb, ${input.reason.trim()})`;
      return { unchanged: false, before, after: input.newBalance };
    });
    if (result.unchanged) return fail("The balance is already that figure.", 422);
    return ok(result);
  } catch (error) { return apiError(error); }
}
