import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";
import { describeTable, flagResults, inputsChangedSinceCalculation, monthEnd } from "@/lib/salary-guide-rules";

// Read-only state for the Salary guide: where one company's salary month is up to and what is in the way. Needs payroll:read for the company.
const query = z.object({ businessHeadId: z.uuid(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const parsed = query.safeParse({ businessHeadId: params.get("businessHeadId"), month: params.get("month") });
    if (!parsed.success) return fail("Choose one company and a month.", 422);
    const { businessHeadId, month } = parsed.data;
    const user = await requireApiUser("payroll:read", businessHeadId);
    if (user instanceof Response) return user;
    const sql = db();
    const start = `${month}-01`;
    const end = monthEnd(month);
    const [head] = await sql<{ name: string; paid_days_rule: string }[]>`SELECT name, paid_days_rule FROM business_heads WHERE id=${businessHeadId}::uuid`;
    if (!head) return fail("Company not found", 404);
    const [attendance] = await sql<{ status: string; employee_count: number; exception_count: number }[]>`SELECT status, employee_count, exception_count FROM attendance_months WHERE business_head_id=${businessHeadId}::uuid AND period_month=${start}::date`;
    const [period] = await sql<{ id: string; status: string; pay_date: string; attendance_cutoff: string; holidays: number; table_typed: boolean; paid_days_table: { from: number; sundays: number; holidays: number }[] | null; calculated_by: string | null; calculated_at: string | null; inputs_changed_at: string | null }[]>`SELECT id, status::text AS status, pay_date::text AS pay_date, attendance_cutoff::text AS attendance_cutoff, coalesce(array_length(national_holidays,1),0)::int AS holidays, (paid_days_table IS NOT NULL) AS table_typed, paid_days_table, calculated_by, calculated_at::text AS calculated_at, inputs_changed_at::text AS inputs_changed_at FROM payroll_periods WHERE business_head_id=${businessHeadId}::uuid AND period_month=${start}::date`;

    const people = await sql<{ code: string; name: string; pay_records: number; employed_days: number; marked_days: number }[]>`SELECT e.employee_code AS code, concat_ws(' ', e.first_name, e.last_name) AS name,
        (SELECT count(*)::int FROM employee_compensation c WHERE c.employee_id=e.id AND c.effective_from<=${end}::date AND (c.effective_to IS NULL OR c.effective_to>=${start}::date)) AS pay_records,
        (least(${end}::date, coalesce(e.last_working_date, ${end}::date)) - greatest(${start}::date, e.date_joined) + 1)::int AS employed_days,
        (SELECT count(*)::int FROM attendance_days d WHERE d.employee_id=e.id AND d.attendance_date BETWEEN greatest(${start}::date, e.date_joined) AND least(${end}::date, coalesce(e.last_working_date, ${end}::date))) AS marked_days
      FROM employees e WHERE e.business_head_id=${businessHeadId}::uuid AND NOT e.payroll_excluded AND e.date_joined<=${end}::date
        AND (e.status IN ('probation','active','notice_period') OR (e.status='separated' AND e.last_working_date>=${start}::date))
      ORDER BY e.employee_code`;
    const missingPay = people.filter(person => !person.pay_records).map(person => ({ code: person.code, name: person.name }));
    const unmarked = people.filter(person => person.employed_days > 0 && person.marked_days < person.employed_days).map(person => ({ code: person.code, name: person.name, days: person.employed_days - person.marked_days }));

    let totals = { people: 0, gross: 0, deductions: 0, net: 0 };
    let flags: ReturnType<typeof flagResults> = [];
    if (period) {
      const results = await sql<{ employee_code: string; employee_name: string; payable_days: number; gross_earnings: number; deductions: number; net_pay: number; prior_net: number | null; advance: number | null }[]>`SELECT e.employee_code, concat_ws(' ', e.first_name, e.last_name) AS employee_name, r.payable_days, r.gross_earnings, r.deductions, r.net_pay, (r.calculation_trace->'context'->>'ADVANCE_ADJUSTED')::numeric AS advance,
          (SELECT r2.net_pay FROM payroll_results r2 JOIN payroll_periods p2 ON p2.id=r2.payroll_period_id WHERE r2.employee_id=r.employee_id AND p2.period_month<${start}::date ORDER BY p2.period_month DESC LIMIT 1) AS prior_net
        FROM payroll_results r JOIN employees e ON e.id=r.employee_id WHERE r.payroll_period_id=${period.id}::uuid ORDER BY e.employee_code`;
      totals = results.reduce((sum, row) => ({ people: sum.people + 1, gross: sum.gross + Number(row.gross_earnings || 0), deductions: sum.deductions + Number(row.deductions || 0), net: sum.net + Number(row.net_pay || 0) }), totals);
      flags = flagResults(results);
    }
    const [agency] = await sql<{ file_name: string; uploaded_at: string; summary: Record<string, number> }[]>`SELECT file_name, uploaded_at::text AS uploaded_at, summary FROM payroll_agency_sheets WHERE payroll_period_id=${period?.id ?? null}::uuid`;
    return ok({
      company: head.name, paidDaysRule: head.paid_days_rule, month, start, end,
      attendance: attendance ? { status: attendance.status, employeeCount: attendance.employee_count, exceptionCount: attendance.exception_count } : null,
      period: period ? { id: period.id, status: period.status, payDate: period.pay_date, holidays: period.holidays, tableTyped: period.table_typed, tableText: describeTable(period.paid_days_table), calculatedBy: period.calculated_by, inputsChanged: inputsChangedSinceCalculation(period.calculated_at, period.inputs_changed_at) } : null,
      agencySheet: agency ? { fileName: agency.file_name, uploadedAt: agency.uploaded_at, summary: agency.summary } : null,
      peopleInRun: people.length, missingPay, unmarked, totals, flags,
      you: { id: user.id, superAdmin: user.roles.some(role => role.code === "SUPER_ADMIN") },
    });
  } catch (error) { return apiError(error); }
}
