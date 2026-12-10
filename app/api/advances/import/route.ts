import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";

// Load opening balances from the advance sheet. The screen has already matched each line to a person; this saves them all or none.
// A person who already has an opening balance is refused (use "Correct balance" instead) so loading twice cannot double anything.
const schema = z.object({
  entryDate: z.iso.date(),
  rows: z.array(z.object({ employeeId: z.uuid(), amount: z.coerce.number().positive().max(100000000), sourceRef: z.string().max(80).optional(), sourceName: z.string().max(120).optional() })).min(1).max(500),
});
export async function POST(request: Request) {
  try {
    const input = schema.parse(await request.json());
    const sql = db();
    const ids = input.rows.map(row => row.employeeId);
    if (new Set(ids).size !== ids.length) return fail("Two lines are matched to the same person. Match each line to a different person, or combine them first.", 422);
    const people = await sql<{ id: string; business_head_id: string; name: string }[]>`SELECT id, business_head_id, concat_ws(' ', first_name, last_name) AS name FROM employees WHERE id = ANY(${ids}::uuid[])`;
    if (people.length !== ids.length) return fail("One of the people was not found. Reload the page and try again.", 404);
    let actor: { id: string } | null = null;
    for (const headId of new Set(people.map(person => person.business_head_id))) { const user = await requireApiUser("payroll:write", headId); if (user instanceof Response) return user; actor = user; }
    const existing = await sql<{ employee_id: string }[]>`SELECT DISTINCT employee_id FROM staff_advance_entries WHERE entry_type = 'opening' AND employee_id = ANY(${ids}::uuid[])`;
    if (existing.length) { const names = people.filter(person => existing.some(row => row.employee_id === person.id)).map(person => person.name); return fail(`${names.join(", ")} already ${names.length === 1 ? "has" : "have"} an opening balance. Remove ${names.length === 1 ? "that line" : "those lines"} (use Correct balance to change it) and try again.`, 409); }
    if (input.entryDate > new Date().toISOString().slice(0, 10)) return fail("The date cannot be in the future.", 422);
    await sql.begin(async tx => {
      for (const row of input.rows) {
        const person = people.find(item => item.id === row.employeeId)!;
        await tx`INSERT INTO staff_advance_entries (employee_id, entry_type, amount, entry_date, source_ref, note, created_by) VALUES (${row.employeeId}::uuid, 'opening', ${row.amount}, ${input.entryDate}::date, ${row.sourceRef || null}, ${row.sourceName ? `Opening balance from the advance sheet (${row.sourceName})` : "Opening balance from the advance sheet"}, ${actor!.id})`;
        await tx`INSERT INTO audit_events (actor_user_id, action, entity_type, entity_id, business_head_id, after_data, reason) VALUES (${actor!.id}, 'advance.opening', 'employee', ${row.employeeId}::uuid, ${person.business_head_id}, ${JSON.stringify({ amount: row.amount, sourceRef: row.sourceRef || null })}::jsonb, 'Opening advance balance loaded from the advance sheet')`;
      }
    });
    return ok({ added: input.rows.length, total: Math.round(input.rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100 });
  } catch (error) { return apiError(error); }
}
