import { z } from "zod";
import { apiError, fail, ok, requireApiUser } from "@/lib/api";
import { db } from "@/lib/database";
import { hasPermissionForScope } from "@/lib/auth";
import { cleanInput } from "@/lib/payroll-input-rules";
import { normaliseTable, type TableRow } from "@/lib/paid-days-rules";

// Salary inputs for one salary month: paid leave granted, extra overtime hours, advance deducted, and "no salary".
// Editable until the month goes to review; the salary run reads them (app/api/payroll/run/route.ts).
const EDITABLE = ["open", "inputs_pending", "validating", "calculated", "review"];
type Period = { id: string; business_head_id: string; period_month: string; status: string };

const rowSchema = z.object({
  employeeId: z.uuid(),
  paidLeaveDays: z.coerce.number().min(0).max(31),
  extraUnpaidDays: z.coerce.number().min(0).max(31).default(0),
  lwwDays: z.coerce.number().min(0).max(31).default(0),
  overtimeHours: z.coerce.number().min(0).max(744),
  advanceDeducted: z.coerce.number().min(0).max(10000000),
  noSalary: z.boolean(),
  note: z.string().max(300).optional(),
});
const saveSchema = z.object({ payrollPeriodId: z.uuid(), rows: z.array(rowSchema).max(500).default([]), holidays: z.array(z.iso.date()).max(12).optional(), paidDaysTable: z.array(z.object({ from: z.number(), sundays: z.number(), holidays: z.number() })).max(12).nullable().optional(), copyTableToOthers: z.boolean().optional(), reason: z.string().min(3).max(300) });

async function loadPeriod(id: string) {
  const [period] = await db()<Period[]>`SELECT id,business_head_id,period_month::text AS period_month,status FROM payroll_periods WHERE id=${id}`;
  return period;
}

export async function GET(request: Request) {
  try {
    const periodId = new URL(request.url).searchParams.get("payrollPeriodId");
    if (!periodId || !z.uuid().safeParse(periodId).success) return fail("Choose a salary month", 422);
    const period = await loadPeriod(periodId);
    if (!period) return fail("Salary month not found", 404);
    const user = await requireApiUser("payroll:read", period.business_head_id);
    if (user instanceof Response) return user;
    const sql = db();
    const monthStart = period.period_month.slice(0, 10);
    const [year, month] = monthStart.split("-").map(Number);
    const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
    const [attendance] = await sql<{ status: string; summary: { employees?: { id: string; expected_days: number; present_days: number; half_days: number; unpaid_days: number | string }[] } | null }[]>`SELECT status,summary FROM attendance_months WHERE business_head_id=${period.business_head_id} AND period_month=${monthStart}::date`;
    const byEmployee = new Map((attendance?.summary?.employees || []).map(row => [row.id, row]));
    const people = await sql<{ id: string; employee_code: string; name: string; position: string | null; date_joined: string; last_working_date: string | null; separation_type: string | null }[]>`
      SELECT e.id,e.employee_code,concat_ws(' ',e.first_name,e.last_name) AS name,e.position,e.date_joined::text AS date_joined,e.last_working_date::text AS last_working_date,
             (SELECT s.separation_type FROM separations s WHERE s.employee_id=e.id ORDER BY s.submitted_date DESC LIMIT 1) AS separation_type
      FROM employees e
      WHERE e.business_head_id=${period.business_head_id} AND e.date_joined<=${monthEnd}::date AND (e.last_working_date IS NULL OR e.last_working_date>=${monthStart}::date)
        AND e.status NOT IN ('candidate','preboarding','archived') AND NOT e.payroll_excluded
      ORDER BY e.employee_code`;
    const [setup] = await sql<{ paid_days_rule: string; holidays: string[]; paid_days_table: TableRow[] | null }[]>`SELECT b.paid_days_rule,p.national_holidays::text[] AS holidays,p.paid_days_table FROM business_heads b JOIN payroll_periods p ON p.business_head_id=b.id WHERE p.id=${period.id}`;
    const [previous] = await sql<{ period_month: string; paid_days_table: TableRow[] }[]>`SELECT period_month::text AS period_month,paid_days_table FROM payroll_periods WHERE business_head_id=${period.business_head_id} AND period_month<${monthStart}::date AND paid_days_table IS NOT NULL ORDER BY period_month DESC LIMIT 1`;
    const dayFacts = await sql<{ employee_id: string; present: number; paid_leave: number }[]>`
      SELECT a.employee_id,coalesce(sum(CASE WHEN a.status IN ('present','work_from_home','on_duty') THEN 1 WHEN a.status='half_day' THEN 0.5 ELSE 0 END),0)::float AS present,(count(*) FILTER (WHERE a.status='paid_leave'))::float AS paid_leave
      FROM attendance_days a JOIN employees e ON e.id=a.employee_id
      WHERE e.business_head_id=${period.business_head_id} AND a.attendance_date>=${monthStart}::date AND a.attendance_date<=${monthEnd}::date AND a.attendance_date>=e.date_joined AND (e.last_working_date IS NULL OR a.attendance_date<=e.last_working_date)
      GROUP BY a.employee_id`;
    const factsBy = new Map(dayFacts.map(row => [row.employee_id, row]));
    const calendarHolidays = (setup?.holidays || []).length ? [] : await sql<{ holiday_date: string }[]>`SELECT DISTINCT holiday_date::text AS holiday_date FROM holidays WHERE active=true AND optional=false AND (business_head_id IS NULL OR business_head_id=${period.business_head_id}) AND holiday_date>=${monthStart}::date AND holiday_date<=${monthEnd}::date ORDER BY 1`;
    const saved = await sql<{ employee_id: string; paid_leave_days: string; extra_unpaid_days: string; lww_days: string; overtime_hours: string; advance_deducted: string; no_salary: boolean; note: string | null }[]>`SELECT employee_id,paid_leave_days,extra_unpaid_days,lww_days,overtime_hours,advance_deducted,no_salary,note FROM payroll_inputs WHERE payroll_period_id=${period.id}`;
    const savedBy = new Map(saved.map(row => [row.employee_id, row]));
    const ledgerRows = await sql<{ employee_id: string; balance: string }[]>`SELECT employee_id, sum(amount)::numeric AS balance FROM staff_advance_entries WHERE employee_id = ANY(${people.map(person => person.id)}::uuid[]) GROUP BY employee_id`;
    const ledgerBy = new Map(ledgerRows.map(row => [row.employee_id, Math.max(0, Number(row.balance))] as [string, number]));
    return ok({
      status: period.status,
      editable: EDITABLE.includes(period.status),
      attendanceStatus: attendance?.status || null,
      year, month,
      paidDaysRule: setup?.paid_days_rule || "marked",
      holidays: setup?.holidays || [],
      paidDaysTable: setup?.paid_days_table || null,
      previousTable: previous ? { month: previous.period_month.slice(0, 7), table: previous.paid_days_table } : null,
      suggestedHolidays: calendarHolidays.map(row => row.holiday_date),
      rows: people.map(person => {
        const a = byEmployee.get(person.id);
        const s = savedBy.get(person.id);
        const unpaid = a ? Number(a.unpaid_days || 0) : null;
        return {
          employeeId: person.id, code: person.employee_code, name: person.name, position: person.position,
          expectedDays: a ? Number(a.expected_days) : null, presentDays: a ? Number(a.present_days) : null, halfDays: a ? Number(a.half_days) : null, unpaidDays: unpaid,
          paidLeaveDays: s ? Number(s.paid_leave_days) : 0, extraUnpaidDays: s ? Number(s.extra_unpaid_days) : 0, lwwDays: s ? Number(s.lww_days) : 0, overtimeHours: s ? Number(s.overtime_hours) : 0, advanceDeducted: s ? Number(s.advance_deducted) : 0, advanceBalance: ledgerBy.get(person.id) || 0,
          // Someone who stopped coming without informing the company gets no salary: suggested until a row is saved.
          noSalary: s ? s.no_salary : person.separation_type === "abandonment", note: s?.note || "",
          stoppedComing: person.separation_type === "abandonment", saved: Boolean(s),
          joinDate: person.date_joined, lastWorkingDate: person.last_working_date,
          presentEquivalent: factsBy.get(person.id)?.present ?? 0, paidLeaveMarked: 0, // Leave marks in attendance are not counted; paid leave is typed here
        };
      }),
    });
  } catch (error) { return apiError(error); }
}

export async function PUT(request: Request) {
  try {
    const input = saveSchema.parse(await request.json());
    const period = await loadPeriod(input.payrollPeriodId);
    if (!period) return fail("Salary month not found", 404);
    const user = await requireApiUser("payroll:write", period.business_head_id);
    if (user instanceof Response) return user;
    if (!EDITABLE.includes(period.status)) return fail(`The salary inputs cannot be changed while the month is ${period.status.replaceAll("_", " ")}`, 409);
    const sql = db();
    const monthStart = period.period_month.slice(0, 10);
    if (input.holidays) {
      const prefix = monthStart.slice(0, 8);
      if (input.holidays.some(day => !day.startsWith(prefix))) return fail("A holiday is outside this salary month", 422);
    }
    let newTable: TableRow[] | null | undefined;
    if (input.paidDaysTable === null) newTable = null;
    else if (input.paidDaysTable) {
      const checked = normaliseTable(input.paidDaysTable);
      if (!checked.ok) return fail(checked.message, 422);
      newTable = checked.table;
    }
    const allowed = await sql<{ id: string }[]>`SELECT id FROM employees WHERE business_head_id=${period.business_head_id} AND id = ANY(${input.rows.map(row => row.employeeId)}::uuid[])`;
    const allowedIds = new Set(allowed.map(row => row.id));
    const stranger = input.rows.find(row => !allowedIds.has(row.employeeId));
    if (stranger) return fail("One of the people is not in this company", 422);
    const copied: string[] = []; const skipped: string[] = [];
    const changed = await sql.begin(async tx => {
      let count = 0;
      if (input.holidays) {
        const days = [...new Set(input.holidays)].sort();
        const [before] = await tx<{ holidays: string[] }[]>`SELECT national_holidays::text[] AS holidays FROM payroll_periods WHERE id=${period.id}`;
        if (JSON.stringify(before?.holidays || []) !== JSON.stringify(days)) {
          await tx`UPDATE payroll_periods SET national_holidays=${days}::date[] WHERE id=${period.id}`;
          await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,before_data,after_data,reason)
                   VALUES (${user.id},'payroll.holidays','payroll_period',${period.id},${period.business_head_id},${JSON.stringify({ holidays: before?.holidays || [] })}::jsonb,${JSON.stringify({ holidays: days })}::jsonb,${input.reason})`;
          count++;
        }
      }
      if (newTable !== undefined) {
        const [before] = await tx<{ table: TableRow[] | null }[]>`SELECT paid_days_table AS "table" FROM payroll_periods WHERE id=${period.id}`;
        if (JSON.stringify(before?.table ?? null) !== JSON.stringify(newTable)) {
          await tx`UPDATE payroll_periods SET paid_days_table=${newTable === null ? null : JSON.stringify(newTable)}::jsonb WHERE id=${period.id}`;
          await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,before_data,after_data,reason)
                   VALUES (${user.id},'payroll.paid_days_table','payroll_period',${period.id},${period.business_head_id},${JSON.stringify({ table: before?.table ?? null })}::jsonb,${JSON.stringify({ table: newTable })}::jsonb,${input.reason})`;
          count++;
        }
        if (input.copyTableToOthers && newTable) {
          // The same month of the other companies that use the table: only where the month is started, still editable and the login may change it.
          const [mine] = await tx<{ holidays: string[] }[]>`SELECT national_holidays::text[] AS holidays FROM payroll_periods WHERE id=${period.id}`;
          const others = await tx<{ id: string; business_head_id: string; name: string; status: string; table: TableRow[] | null; holidays: string[] }[]>`SELECT p.id,p.business_head_id,b.name,p.status::text AS status,p.paid_days_table AS "table",p.national_holidays::text[] AS holidays FROM payroll_periods p JOIN business_heads b ON b.id=p.business_head_id WHERE p.period_month=${monthStart}::date AND p.id<>${period.id} AND b.paid_days_rule='velite_table' AND b.active ORDER BY b.name`;
          for (const other of others) {
            if (!EDITABLE.includes(other.status)) { skipped.push(`${other.name} (month is ${other.status.replaceAll("_", " ")})`); continue; }
            if (!hasPermissionForScope(user, "payroll:write", other.business_head_id)) { skipped.push(`${other.name} (no permission)`); continue; }
            // National holidays are the same for every company: copy them too where the other company has not added any yet.
            if (!(other.holidays || []).length && (mine?.holidays || []).length) {
              await tx`UPDATE payroll_periods SET national_holidays=${mine.holidays}::date[],inputs_changed_at=now() WHERE id=${other.id}`;
              await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,before_data,after_data,reason)
                       VALUES (${user.id},'payroll.holidays','payroll_period',${other.id},${other.business_head_id},${JSON.stringify({ holidays: [] })}::jsonb,${JSON.stringify({ holidays: mine.holidays, copiedFrom: period.id })}::jsonb,${input.reason})`;
              if (!copied.includes(other.name)) copied.push(other.name);
            }
            if (JSON.stringify(other.table ?? null) === JSON.stringify(newTable)) continue;
            await tx`UPDATE payroll_periods SET paid_days_table=${JSON.stringify(newTable)}::jsonb,inputs_changed_at=now() WHERE id=${other.id}`;
            await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,before_data,after_data,reason)
                     VALUES (${user.id},'payroll.paid_days_table','payroll_period',${other.id},${other.business_head_id},${JSON.stringify({ table: other.table ?? null })}::jsonb,${JSON.stringify({ table: newTable, copiedFrom: period.id })}::jsonb,${input.reason})`;
            if (!copied.includes(other.name)) copied.push(other.name);
          }
          const started = new Set(others.map(other => other.business_head_id));
          const missing = await tx<{ name: string }[]>`SELECT b.name FROM business_heads b WHERE b.paid_days_rule='velite_table' AND b.active AND b.id<>${period.business_head_id} AND NOT (b.id = ANY(${[...started]}::uuid[])) ORDER BY b.name`;
          for (const company of missing) skipped.push(`${company.name} (salary month not started yet)`);
        }
      }
      for (const row of input.rows) {
        const clean = cleanInput(row);
        const [before] = await tx<{ paid_leave_days: string; extra_unpaid_days: string; lww_days: string; overtime_hours: string; advance_deducted: string; no_salary: boolean }[]>`SELECT paid_leave_days,extra_unpaid_days,lww_days,overtime_hours,advance_deducted,no_salary FROM payroll_inputs WHERE payroll_period_id=${period.id} AND employee_id=${row.employeeId}`;
        const isEmpty = clean.paidLeaveDays === 0 && clean.extraUnpaidDays === 0 && clean.lwwDays === 0 && clean.overtimeHours === 0 && clean.advanceDeducted === 0 && !clean.noSalary && !(row.note || "").trim();
        if (!before && isEmpty) continue;
        if (before && Number(before.paid_leave_days) === clean.paidLeaveDays && Number(before.extra_unpaid_days) === clean.extraUnpaidDays && Number(before.lww_days) === clean.lwwDays && Number(before.overtime_hours) === clean.overtimeHours && Number(before.advance_deducted) === clean.advanceDeducted && before.no_salary === clean.noSalary) {
          await tx`UPDATE payroll_inputs SET note=${(row.note || "").trim() || null} WHERE payroll_period_id=${period.id} AND employee_id=${row.employeeId}`;
          continue;
        }
        await tx`INSERT INTO payroll_inputs (payroll_period_id,employee_id,paid_leave_days,extra_unpaid_days,lww_days,overtime_hours,advance_deducted,no_salary,note,updated_by,updated_at)
                 VALUES (${period.id},${row.employeeId},${clean.paidLeaveDays},${clean.extraUnpaidDays},${clean.lwwDays},${clean.overtimeHours},${clean.advanceDeducted},${clean.noSalary},${(row.note || "").trim() || null},${user.id},now())
                 ON CONFLICT (payroll_period_id,employee_id) DO UPDATE SET paid_leave_days=EXCLUDED.paid_leave_days,extra_unpaid_days=EXCLUDED.extra_unpaid_days,lww_days=EXCLUDED.lww_days,overtime_hours=EXCLUDED.overtime_hours,advance_deducted=EXCLUDED.advance_deducted,no_salary=EXCLUDED.no_salary,note=EXCLUDED.note,updated_by=EXCLUDED.updated_by,updated_at=now()`;
        await tx`INSERT INTO audit_events (actor_user_id,action,entity_type,entity_id,business_head_id,before_data,after_data,reason)
                 VALUES (${user.id},'payroll.inputs',${"payroll_period"},${period.id},${period.business_head_id},${JSON.stringify(before ? { paidLeaveDays: Number(before.paid_leave_days), extraUnpaidDays: Number(before.extra_unpaid_days), lwwDays: Number(before.lww_days), overtimeHours: Number(before.overtime_hours), advanceDeducted: Number(before.advance_deducted), noSalary: before.no_salary } : null)}::jsonb,${JSON.stringify({ employeeId: row.employeeId, periodMonth: monthStart, ...clean })}::jsonb,${input.reason})`;
        count++;
      }
      if (count > 0) await tx`UPDATE payroll_periods SET inputs_changed_at=now() WHERE id=${period.id}`;
      return count;
    });
    return ok({ changed, copiedTo: copied, skipped });
  } catch (error) { return apiError(error); }
}
