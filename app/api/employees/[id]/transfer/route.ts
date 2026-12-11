import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { hasPermissionForScope } from "@/lib/auth";
import { effectiveDateProblem, suggestNextCode, transferBlockers, validStaffCode } from "@/lib/company-transfer-rules";
import { db } from "@/lib/database";

// Moves a working person to another company from a date. Their history stays where it was (closed months do not change); from the date they belong to the new company.
const schema = z.object({
  businessHeadId: z.uuid(), effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), departmentId: z.uuid().nullable().optional(),
  newCode: z.string().trim().max(30).optional(), reason: z.string().trim().min(5).max(2000), dryRun: z.boolean().optional(),
});
type Query = ReturnType<typeof db>;
type Employee = { id: string; employee_code: string; business_head_id: string; department_id: string | null; status: string; date_joined: string | null; user_id: string | null; first_name: string; last_name: string | null };
const WORKING = ["probation", "active", "notice_period"];
const monthName = (value: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value.slice(0, 7)}-01T00:00:00Z`));

async function assess(q: Query, employee: Employee, input: z.infer<typeof schema>) {
  const [from] = await q<{ name: string }[]>`SELECT name FROM business_heads WHERE id=${employee.business_head_id}`;
  const [to] = await q<{ name: string; active: boolean }[]>`SELECT name,active FROM business_heads WHERE id=${input.businessHeadId}`;
  if (!to || !to.active) return { error: "Company not found" as const };
  const blockers: string[] = [];
  const problem = effectiveDateProblem(input.effectiveDate, employee.date_joined);
  if (problem) blockers.push(problem);
  if (!WORKING.includes(employee.status)) blockers.push("Only people who are working (probation, active or notice period) can be transferred.");
  const month = input.effectiveDate.slice(0, 7) + "-01";
  const results = await q<{ company: string; month: string }[]>`SELECT b.name AS company, p.period_month::text AS month FROM payroll_results r JOIN payroll_periods p ON p.id=r.payroll_period_id JOIN business_heads b ON b.id=p.business_head_id WHERE r.employee_id=${employee.id} AND p.period_month>=${month}::date`;
  const inputs = await q<{ company: string; month: string }[]>`SELECT b.name AS company, p.period_month::text AS month FROM payroll_inputs i JOIN payroll_periods p ON p.id=i.payroll_period_id JOIN business_heads b ON b.id=p.business_head_id WHERE i.employee_id=${employee.id} AND p.period_month>=${month}::date`;
  const months = await q<{ company: string; month: string; status: string }[]>`SELECT b.name AS company, m.period_month::text AS month, m.status::text AS status FROM attendance_months m JOIN business_heads b ON b.id=m.business_head_id WHERE m.business_head_id IN (${employee.business_head_id},${input.businessHeadId}) AND m.period_month>=${month}::date`;
  blockers.push(...transferBlockers({ results: results.map(row => ({ company: row.company, month: monthName(row.month) })), inputs: inputs.map(row => ({ company: row.company, month: monthName(row.month) })), attendanceMonths: months.map(row => ({ company: row.company, month: monthName(row.month), status: row.status })) }));
  let departmentName: string | null = null;
  if (input.departmentId) {
    const [department] = await q<{ name: string }[]>`SELECT name FROM departments WHERE id=${input.departmentId} AND business_head_id=${input.businessHeadId} AND active=true`;
    if (!department) blockers.push("That department does not belong to the new company.");
    departmentName = department?.name ?? null;
  }
  const taken = await q<{ employee_code: string }[]>`SELECT employee_code FROM employees`;
  const here = await q<{ employee_code: string }[]>`SELECT employee_code FROM employees WHERE business_head_id=${input.businessHeadId}`;
  const takenSet = new Set(taken.map(row => row.employee_code.toLowerCase()));
  const suggestedCode = suggestNextCode(here.map(row => row.employee_code), takenSet);
  const newCode = (input.newCode || "").trim();
  if (newCode && newCode !== employee.employee_code) {
    if (!validStaffCode(newCode)) blockers.push("The new staff code may use letters, numbers and . _ / - only (up to 30 characters).");
    else if (takenSet.has(newCode.toLowerCase())) blockers.push(`The staff code ${newCode} is already used by someone else.`);
  }
  const warnings: string[] = [];
  const [pay] = await q<{ n: number }[]>`SELECT count(*)::int AS n FROM employee_compensation WHERE employee_id=${employee.id} AND effective_from<=${input.effectiveDate}::date AND (effective_to IS NULL OR effective_to>=${input.effectiveDate}::date)`;
  if (!pay.n) warnings.push("There is no pay record in force on that date. Add one before calculating salary.");
  const [leave] = await q<{ n: number }[]>`SELECT count(*)::int AS n FROM leave_requests WHERE employee_id=${employee.id} AND status='pending' AND end_date>=${input.effectiveDate}::date`;
  if (leave.n) warnings.push(`${leave.n} leave request(s) from that date are still waiting. Decide them before or after the move.`);
  if (employee.user_id) {
    const [roles] = await q<{ n: number }[]>`SELECT count(*)::int AS n FROM user_roles WHERE user_id=${employee.user_id} AND business_head_id=${employee.business_head_id}`;
    if (roles.n) warnings.push(`This person has a login with ${roles.n} role(s) limited to ${from.name}. Review them in Settings.`);
  }
  return { from: from.name, to: to.name, blockers, warnings, suggestedCode, currentCode: employee.employee_code, departmentName };
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const input = schema.parse(await request.json());
    const sql = db();
    const [record] = await sql<Employee[]>`SELECT id,employee_code,business_head_id,department_id,status::text AS status,date_joined::text AS date_joined,user_id,first_name,last_name FROM employees WHERE id=${id}`;
    if (!record) return fail("Employee not found", 404);
    const user = await requireApiUser("people:write", record.business_head_id, record.department_id);
    if (user instanceof Response) return user;
    if (!user.roles.some(role => role.code === "SUPER_ADMIN" || role.code === "HR_ADMIN")) return fail("Only HR administrators can transfer a person to another company", 403);
    if (!hasPermissionForScope(user, "people:write", input.businessHeadId)) return fail("You do not have permission for the new company", 403);
    if (input.businessHeadId === record.business_head_id) return fail("This person is already in that company", 409);

    if (input.dryRun) {
      const preview = await assess(sql, record, input);
      if ("error" in preview) return fail(preview.error as string, 404);
      return ok({ ...preview, canMove: preview.blockers.length === 0 });
    }
    const result = await sql.begin(async tx => {
      const [locked] = await tx<Employee[]>`SELECT id,employee_code,business_head_id,department_id,status::text AS status,date_joined::text AS date_joined,user_id,first_name,last_name FROM employees WHERE id=${id} FOR UPDATE`;
      if (locked.business_head_id !== record.business_head_id) return { error: "This person was changed by someone else. Reload and try again." };
      const plan = await assess(tx as unknown as Query, locked, input);
      if ("error" in plan) return { error: plan.error as string };
      if (plan.blockers.length) return { error: plan.blockers.join(" ") };
      const code = (input.newCode || "").trim() || locked.employee_code;
      await tx`UPDATE employees SET business_head_id=${input.businessHeadId},department_id=${input.departmentId ?? null},employee_code=${code},legal_entity_id=NULL,work_location_id=NULL,cost_centre_id=NULL,job_position_id=NULL,updated_at=now() WHERE id=${id}`;
      const before = { businessHead: plan.from, employeeCode: locked.employee_code, departmentId: locked.department_id };
      const after = { businessHead: plan.to, employeeCode: code, departmentId: input.departmentId ?? null };
      await tx`INSERT INTO employee_events (employee_id,event_type,effective_date,previous_values,new_values,reason,approved_by,created_by) VALUES (${id},'company_transfer',${input.effectiveDate}::date,${tx.json(before)},${tx.json(after)},${input.reason},${user.id},${user.id})`;
      for (const head of [locked.business_head_id, input.businessHeadId]) {
        await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,before_data,after_data,reason) VALUES (${user.id},'employee.company_transfer','employee',${id},${head},${tx.json(before)},${tx.json({ ...after, effectiveDate: input.effectiveDate })},${input.reason})`;
      }
      return { done: { from: plan.from, to: plan.to, effectiveDate: input.effectiveDate, employeeCode: code } };
    });
    if ("error" in result) return fail(result.error as string, 409);
    return ok(result.done);
  } catch (error) { return apiError(error); }
}
