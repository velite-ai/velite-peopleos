"use client";
/* Salary guide: one checklist for one company and month. It shows the step the month has reached, what is in the way, and one button that does the next step.
   Everything it does goes through the normal attendance / payroll APIs (same checks and audit entries as the buttons elsewhere). Super Administrator only. */
/* eslint-disable react-hooks/set-state-in-effect */

import { AgencyCompare } from "./agency-compare";
import { useCallback, useEffect, useState } from "react";
import { defaultGuideMonth, defaultPayDate, guideSteps, monthEnd, type Flag, type GuideStepKey } from "@/lib/salary-guide-rules";

type Guide = {
  company: string; paidDaysRule: string; month: string;
  attendance: { status: string; employeeCount: number; exceptionCount: number } | null;
  period: { id: string; status: string; payDate: string; holidays: number; tableTyped: boolean; tableText: string; calculatedBy: string | null; inputsChanged: boolean } | null;
  agencySheet: { fileName: string; uploadedAt: string; summary: Record<string, number> } | null;
  peopleInRun: number; missingPay: { code: string; name: string }[]; unmarked: { code: string; name: string; days: number }[];
  totals: { people: number; gross: number; deductions: number; net: number }; flags: Flag[];
};
type PeriodLike = { period_month: string; status: string };

const money = (value: unknown) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(value || 0));
const monthName = (value: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
const names = (items: { code: string; name: string }[], max = 8) => items.slice(0, max).map(item => `${item.name} (${item.code})`).join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");

async function call(path: string, payload: unknown) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message || "That step could not be completed.");
  return body?.data;
}

export function PayrollGuide({ businessHeadId, periods, refreshKey, flash, onChanged, onSelectPeriod }: { businessHeadId: string; periods: PeriodLike[]; refreshKey: number; flash: (message: string) => void; onChanged: () => void; onSelectPeriod: (periodId: string) => void }) {
  const [month, setMonth] = useState<string>(() => defaultGuideMonth(new Date().toISOString().slice(0, 10), periods.map(item => ({ month: String(item.period_month).slice(0, 10), status: item.status }))));
  const [guide, setGuide] = useState<Guide | null>(null); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [payDate, setPayDate] = useState(() => defaultPayDate(month));
  useEffect(() => { setPayDate(defaultPayDate(month)); }, [month]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/payroll/guide?businessHeadId=${encodeURIComponent(businessHeadId)}&month=${encodeURIComponent(month)}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error?.message || "The guide could not be loaded.");
      setGuide(body.data);
    } catch (error) { setGuide(null); flash((error as Error).message); } finally { setLoading(false); }
  }, [businessHeadId, month, flash]);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { if (guide?.period?.id) onSelectPeriod(guide.period.id); }, [guide?.period?.id, onSelectPeriod]);

  const attendanceStatus = (guide?.attendance?.status || "none") as "none" | "open" | "review" | "locked";
  const { steps, current } = guideSteps({ attendance: attendanceStatus, unmarked: guide?.unmarked.length || 0, periodStatus: guide?.period?.status || null });
  const period = guide?.period;

  async function run(label: string, work: () => Promise<void>) {
    setBusy(true);
    try { await work(); flash(label); onChanged(); } catch (error) { flash((error as Error).message); onChanged(); } finally { setBusy(false); }
  }
  const lockAttendance = () => run("Attendance is locked.", async () => {
    const base = { businessHeadId, periodMonth: `${month}-01` };
    if (attendanceStatus !== "review") { await call("/api/attendance/months", { ...base, action: "summarize", reason: "Salary guide: month summary" }); await call("/api/attendance/months", { ...base, action: "review", reason: "Salary guide: sent for checking" }); }
    await call("/api/attendance/months", { ...base, action: "lock", reason: "Salary guide: attendance finalised for salary" });
  });
  const startMonth = () => run(`${monthName(month)} started.`, async () => { await call("/api/payroll/periods", { businessHeadId, periodMonth: `${month}-01`, attendanceCutoff: monthEnd(month), payDate }); });
  const calculate = () => run("Salary calculated.", async () => { await call("/api/payroll/run", { payrollPeriodId: period!.id, action: "calculate" }); });
  const approve = () => { if (guide?.agencySheet && !window.confirm(`The agency sheet "${guide.agencySheet.fileName}" is attached. Approving will set every person's salary to the sheet (net payable ₹${Math.round(Number(guide.agencySheet.summary?.sheetNet || 0)).toLocaleString("en-IN")}; the app calculated ₹${Math.round(Number(guide.agencySheet.summary?.appNet || 0)).toLocaleString("en-IN")}). Continue?`)) return; return run("Salary approved.", async () => { await call("/api/payroll/approve", { payrollPeriodId: period!.id, decision: "approve", reason: "Reviewed in the Salary guide: totals and the people listed for checking" }); }); };
  const sendBack = () => { if (!window.confirm("Send this month back so the salary inputs can be changed? The approval is cancelled and you will calculate again.")) return; return run("Sent back. Change the inputs, then calculate again.", async () => { await call("/api/payroll/approve", { payrollPeriodId: period!.id, decision: "return", reason: "Salary guide: sent back to change the salary inputs" }); }); };
  const lock = () => run("Salary locked. Payslips are being made.", async () => { await call("/api/payroll/run", { payrollPeriodId: period!.id, action: "lock" }); });
  const markPaid = async () => {
    const paymentReference = window.prompt("Bank or payment reference (for example the batch number or date):"); if (!paymentReference) return;
    await run("Marked as paid.", async () => { await call("/api/payroll/run", { payrollPeriodId: period!.id, action: "mark_paid", paymentReference }); });
  };
  const goToInputs = () => document.getElementById("salary-inputs")?.scrollIntoView({ behavior: "smooth", block: "start" });

  function body(key: GuideStepKey) {
    if (!guide) return null;
    if (key === "attendance") return <>
      <p>{attendanceStatus === "none" ? "Attendance has not been summarised for this month." : attendanceStatus === "locked" ? "Attendance is locked." : `Attendance is ${attendanceStatus === "review" ? "waiting to be locked" : "open"}.`}</p>
      {guide.unmarked.length > 0 ? <p className="guide-warn"><b>{guide.unmarked.length} {guide.unmarked.length === 1 ? "person has" : "people have"} days not marked:</b> {names(guide.unmarked)}. Mark them in Attendance, then come back here.</p> : <button className="primary" disabled={busy} onClick={lockAttendance}>{busy ? "Working…" : "Lock attendance now"}</button>}
    </>;
    if (key === "start") return <>
      <p>Attendance is locked. Start the salary month for {guide.company}.</p>
      <label className="guide-field">Pay date <input type="date" value={payDate} onChange={event => setPayDate(event.target.value)} /></label>
      <button className="primary" disabled={busy || !payDate} onClick={startMonth}>{busy ? "Working…" : `Start ${monthName(month)}`}</button>
    </>;
    if (key === "inputs") return <>
      <p>{guide.paidDaysRule === "velite_table" ? <>National holidays added: <b>{period?.holidays ?? 0}</b> · Paid-days table: <b>{period?.tableTyped ? "typed for this month" : "automatic"}</b>. </> : null}Fill paid leave, overtime and advances in <b>Salary inputs</b> below, press Save there, then calculate.{guide.paidDaysRule !== "velite_table" ? " After calculating you can upload the agency's sheet at the next step to compare." : ""}</p>
      {guide.missingPay.length > 0 && <p className="guide-warn"><b>{guide.missingPay.length} without a pay record:</b> {names(guide.missingPay)}. Add their pay under Staff → Pay, PF &amp; bank → Compensation history, or they will have no salary line.</p>}
      <div className="guide-actions"><button className="secondary" onClick={goToInputs}>Go to Salary inputs ↓</button><button className="primary" disabled={busy} onClick={calculate}>{busy ? "Working…" : "Calculate payroll"}</button></div>
    </>;
    if (key === "check") return <>
      <p><b>{guide.totals.people}</b> people · gross <b>{money(guide.totals.gross)}</b> · deductions <b>{money(guide.totals.deductions)}</b> · take-home <b>{money(guide.totals.net)}</b></p>
      {guide.paidDaysRule === "velite_table" && period && <p className="guide-table-used">Paid-days table used: <b>{period.tableText}</b></p>}
      {guide.flags.length > 0 ? <div className="guide-warn"><b>Please look at these {guide.flags.length} {guide.flags.length === 1 ? "person" : "people"} first:</b><ul>{guide.flags.slice(0, 12).map(flag => <li key={flag.code}>{flag.name} ({flag.code}) — {flag.reason}</li>)}</ul>{guide.flags.length > 12 && <small>…and {guide.flags.length - 12} more in the register below.</small>}</div> : <p className="guide-ok">Nobody stands out: everyone has days paid and no big change from last month.</p>}
      {guide.paidDaysRule !== "velite_table" && period && <details className="agency-details"><summary>Check against the agency&apos;s sheet</summary><AgencyCompare periodId={period.id} company={guide.company} month={guide.month} attached={guide.agencySheet} editable={["open", "inputs_pending", "validating", "calculated", "review"].includes(period.status)} flash={flash} onChanged={() => { load(); onChanged(); }} /></details>}
      {period?.inputsChanged && <p className="guide-warn"><b>The salary inputs, holidays or paid-days table were changed after the last calculation.</b> The register below does not show them yet. Press <b>Calculate again</b> before approving.</p>}
      <div className="guide-actions"><button className="secondary" onClick={goToInputs}>Change salary inputs</button><button className={period?.inputsChanged ? "primary" : "secondary"} disabled={busy} onClick={calculate}>Calculate again</button><button className="primary" disabled={busy || !!period?.inputsChanged} title={period?.inputsChanged ? "Calculate again first" : undefined} onClick={approve}>{busy ? "Working…" : "Approve salary"}</button></div>
    </>;
    if (key === "lock") return <><p>Approved. Locking freezes the figures and makes each person&apos;s payslip.</p>{guide.paidDaysRule === "velite_table" && period && <p className="guide-table-used">Paid-days table used: <b>{period.tableText}</b></p>}{guide.paidDaysRule !== "velite_table" && period && <details className="agency-details"><summary>Check against the agency&apos;s sheet</summary><AgencyCompare periodId={period.id} company={guide.company} month={guide.month} attached={guide.agencySheet} editable={["open", "inputs_pending", "validating", "calculated", "review"].includes(period.status)} flash={flash} onChanged={() => { load(); onChanged(); }} /></details>}<div className="guide-actions"><button className="secondary" disabled={busy} onClick={sendBack}>Send back to change inputs</button><button className="primary" disabled={busy} onClick={lock}>{busy ? "Working…" : "Lock salary"}</button></div></>;
    return <><p>Locked: take-home total <b>{money(guide.totals.net)}</b>. After the bank payment is made, mark it as paid.</p><button className="primary" disabled={busy} onClick={markPaid}>{busy ? "Working…" : "Mark as paid"}</button></>;
  }

  return <section className="panel salary-guide">
    <div className="panel-head padded"><div><h2>Salary guide{guide ? ` · ${guide.company}` : ""}</h2><p>Follow the steps in order. When one is done, the next opens by itself.</p></div><label className="guide-field">Month <input type="month" value={month} onChange={event => event.target.value && setMonth(event.target.value)} /></label></div>
    {loading && !guide ? <div className="empty-state padded">Loading…</div> : guide && <ol className="guide-steps">
      {steps.map((step, index) => <li key={step.key} className={step.state}>
        <i>{step.state === "done" ? "✓" : index + 1}</i>
        <div><strong>{step.title}</strong>{step.state === "current" && <div className="guide-body">{body(step.key)}</div>}</div>
      </li>)}
      {current === "finished" && <li className="done finished"><i>✓</i><div><strong>All done for {monthName(month)}.</strong><div className="guide-body"><p>Take-home total {money(guide.totals.net)} for {guide.totals.people} people.</p></div></div></li>}
    </ol>}
  </section>;
}
