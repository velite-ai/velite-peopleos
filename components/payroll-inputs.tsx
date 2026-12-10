"use client";
/* Salary inputs: paid leave, extra overtime hours, advance deducted and "no salary" for one salary month, and (for companies that use
   Velite's paid-days table) the month's national holidays with each person's paid days worked out live.
   Saved with PUT /api/payroll/inputs; the salary run (Calculate payroll) reads them. */
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useMemo, useState } from "react";
import { advanceWarnings } from "@/lib/advance-rules";
import { bandsFor, computePaidDays, holidayFromDay, monthCalendar, normaliseTable, rowEnd, tableFromBands, type TableRow } from "@/lib/paid-days-rules";

type Row = {
  employeeId: string; code: string; name: string; position: string | null;
  expectedDays: number | null; presentDays: number | null; halfDays: number | null; unpaidDays: number | null;
  paidLeaveDays: number; extraUnpaidDays: number; lwwDays?: number; overtimeHours: number; advanceDeducted: number; advanceBalance?: number; noSalary: boolean; note: string; stoppedComing: boolean; saved: boolean;
  joinDate: string; lastWorkingDate: string | null; presentEquivalent: number; paidLeaveMarked: number;
};
type Loaded = { status: string; editable: boolean; attendanceStatus: string | null; year: number; month: number; paidDaysRule: string; holidays: string[]; suggestedHolidays: string[]; paidDaysTable: TableRow[] | null; previousTable: { month: string; table: TableRow[] } | null; rows: Row[] };
type TableDraftRow = { from: string; sundays: string; holidays: string };
type Draft = { paidLeaveDays: string; extraUnpaidDays: string; lwwDays: string; overtimeHours: string; advanceDeducted: string; noSalary: boolean; note: string };

const toDraft = (row: Row): Draft => ({ paidLeaveDays: row.paidLeaveDays ? String(row.paidLeaveDays) : "", extraUnpaidDays: row.extraUnpaidDays ? String(row.extraUnpaidDays) : "", lwwDays: row.lwwDays ? String(row.lwwDays) : "", overtimeHours: row.overtimeHours ? String(row.overtimeHours) : "", advanceDeducted: row.advanceDeducted ? String(row.advanceDeducted) : "", noSalary: row.noSalary, note: row.note });
const same = (a: Draft, b: Draft) => Number(a.paidLeaveDays || 0) === Number(b.paidLeaveDays || 0) && Number(a.extraUnpaidDays || 0) === Number(b.extraUnpaidDays || 0) && Number(a.lwwDays || 0) === Number(b.lwwDays || 0) && Number(a.overtimeHours || 0) === Number(b.overtimeHours || 0) && Number(a.advanceDeducted || 0) === Number(b.advanceDeducted || 0) && a.noSalary === b.noSalary && a.note.trim() === b.note.trim();
const nice = (value: string) => value.toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase()).replace(/\s+/g, " ").trim();
const toTableDraft = (table: TableRow[] | null): TableDraftRow[] | null => table ? table.map(row => ({ from: String(row.from), sundays: String(row.sundays), holidays: String(row.holidays) })) : null;
const draftNumbers = (draft: TableDraftRow[]): TableRow[] => draft.map(row => ({ from: row.from.trim() === "" ? NaN : Number(row.from), sundays: row.sundays.trim() === "" ? NaN : Number(row.sundays), holidays: row.holidays.trim() === "" ? NaN : Number(row.holidays) }));
const monthName = (value: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
const dayLabel = (value: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

export function PayrollInputs({ periodId, monthLabel, refreshKey, flash, onSaved }: { periodId: string; monthLabel: string; refreshKey: number; flash: (message: string) => void; onSaved: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [original, setOriginal] = useState<Record<string, Draft>>({});
  const [holidays, setHolidays] = useState<string[]>([]);
  const [savedHolidays, setSavedHolidays] = useState<string[]>([]);
  const [newHoliday, setNewHoliday] = useState("");
  const [tableDraft, setTableDraft] = useState<TableDraftRow[] | null>(null);
  const [savedTable, setSavedTable] = useState<TableDraftRow[] | null>(null);
  const [copyToOthers, setCopyToOthers] = useState(true);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  const load = useCallback(async () => {
    const response = await fetch(`/api/payroll/inputs?payrollPeriodId=${encodeURIComponent(periodId)}`);
    const body = await response.json().catch(() => null);
    if (!response.ok) { flash(body?.error?.message || "The salary inputs could not be loaded."); return; }
    const data = body.data as Loaded;
    setLoaded(data);
    const next: Record<string, Draft> = {};
    for (const row of data.rows) next[row.employeeId] = toDraft(row);
    setDrafts(next); setOriginal(next);
    setHolidays(data.holidays || []); setSavedHolidays(data.holidays || []);
    setTableDraft(toTableDraft(data.paidDaysTable)); setSavedTable(toTableDraft(data.paidDaysTable));
  }, [periodId, flash]);
  useEffect(() => { setLoaded(null); load(); }, [load, refreshKey]);

  const table = loaded?.paidDaysRule === "velite_table";
  const calendar = useMemo(() => loaded ? monthCalendar(loaded.year, loaded.month, holidays) : null, [loaded, holidays]);
  const bands = useMemo(() => calendar ? bandsFor(calendar) : [], [calendar]);
  const rows = useMemo(() => (loaded?.rows || []).filter(row => !search.trim() || `${row.name} ${row.code}`.toLowerCase().includes(search.trim().toLowerCase())), [loaded, search]);
  const changed = useMemo(() => (loaded?.rows || []).filter(row => drafts[row.employeeId] && original[row.employeeId] && !same(drafts[row.employeeId], original[row.employeeId])), [loaded, drafts, original]);
  const holidaysChanged = JSON.stringify([...holidays].sort()) !== JSON.stringify([...savedHolidays].sort());
  const tableChanged = JSON.stringify(tableDraft) !== JSON.stringify(savedTable);
  const checkedTable = useMemo(() => tableDraft ? normaliseTable(draftNumbers(tableDraft)) : null, [tableDraft]);
  const tableProblem = checkedTable && !checkedTable.ok ? checkedTable.message : "";
  const activeTable: TableRow[] | null = checkedTable && checkedTable.ok ? checkedTable.table : null;
  const editable = Boolean(loaded?.editable);
  const set = (id: string, patch: Partial<Draft>) => setDrafts(current => ({ ...current, [id]: { ...current[id], ...patch } }));
  const editRow = (index: number, patch: Partial<TableDraftRow>) => setTableDraft(current => current ? current.map((row, i) => i === index ? { ...row, ...patch } : row) : current);
  const addHoliday = () => {
    if (!loaded) return;
    const made = holidayFromDay(newHoliday, loaded.year, loaded.month);
    if (!made.ok) return flash(made.message);
    if (holidays.includes(made.date)) return flash(`${dayLabel(made.date)} is already added.`);
    setHolidays(current => [...current, made.date].sort()); setNewHoliday("");
  };

  async function save() {
    if (!changed.length && !holidaysChanged && !tableChanged) return;
    if (tableProblem) { flash(tableProblem); return; }
    const reason = window.prompt("Reason for these salary inputs:", `Salary inputs for ${monthLabel}`);
    if (!reason) return;
    setBusy(true);
    try {
      const response = await fetch("/api/payroll/inputs", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payrollPeriodId: periodId, reason, ...(holidaysChanged ? { holidays } : {}), ...(tableChanged ? { paidDaysTable: activeTable } : {}), ...(tableChanged && activeTable ? { copyTableToOthers: copyToOthers } : {}),
          rows: changed.map(row => { const d = drafts[row.employeeId]; return { employeeId: row.employeeId, paidLeaveDays: Number(d.paidLeaveDays || 0), extraUnpaidDays: Number(d.extraUnpaidDays || 0), lwwDays: Number(d.lwwDays || 0), overtimeHours: Number(d.overtimeHours || 0), advanceDeducted: Number(d.advanceDeducted || 0), noSalary: d.noSalary, note: d.note.trim() }; }),
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error?.message || "The salary inputs could not be saved.");
      const result = body.data as { copiedTo?: string[]; skipped?: string[] };
      const extra = [result.copiedTo?.length ? `The table was also saved for ${result.copiedTo.join(", ")}.` : "", result.skipped?.length ? `Not copied to: ${result.skipped.join("; ")}.` : ""].filter(Boolean).join(" ");
      flash(`Saved. Now press “Calculate payroll” to use them. ${extra}`.trim());
      await load(); onSaved();
    } catch (error) { flash((error as Error).message); } finally { setBusy(false); }
  }

  if (!loaded || !calendar) return <section className="panel salary-inputs"><div className="panel-head padded"><div><h2>Salary inputs</h2><p>Loading…</p></div></div></section>;
  const withInputs = (loaded.rows || []).filter(row => { const d = drafts[row.employeeId]; return d && (Number(d.paidLeaveDays || 0) || Number(d.extraUnpaidDays || 0) || Number(d.lwwDays || 0) || Number(d.overtimeHours || 0) || Number(d.advanceDeducted || 0) || d.noSalary); }).length;
  const pending = changed.length + (holidaysChanged ? 1 : 0) + (tableChanged ? 1 : 0);
  const monthTitle = monthName(`${loaded.year}-${String(loaded.month).padStart(2, "0")}`);

  return <section className="panel table-panel salary-inputs">
    <div className="panel-head padded"><div><h2>Salary inputs</h2><p>Paid leave, overtime and advances are decided while working out the salary. Fill them in here, save, then press “Calculate payroll”.{withInputs ? ` ${withInputs} ${withInputs === 1 ? "person has" : "people have"} inputs.` : ""}</p></div>
      <div className="salary-inputs-tools"><button className="secondary" onClick={() => setOpen(value => !value)}>{open ? "Hide" : "Show"}</button></div></div>
    {open && <>
      {loaded.attendanceStatus !== "locked" && <div className="form-hint salary-inputs-note">Attendance for this month is not locked yet. Lock it in Attendance first; the salary cannot be calculated before that.</div>}
      {!loaded.editable && <div className="form-hint salary-inputs-note">The month is {loaded.status.replaceAll("_", " ")}, so these inputs can no longer be changed.</div>}
      {table && <div className="paid-days-box">
        <div><b>Paid days by Velite’s table.</b> This month: {calendar.calendarDays} days, {calendar.sundays.length} Sundays, {calendar.holidays.length} national {calendar.holidays.length === 1 ? "holiday" : "holidays"} = <b>{calendar.workingDays} working days</b>.
          Sundays and holidays are granted by days present: {(activeTable ? activeTable.map(row => `${row.from}+ → ${row.sundays} ${row.sundays === 1 ? "Sunday" : "Sundays"} + ${row.holidays} ${row.holidays === 1 ? "holiday" : "holidays"}`) : [...bands].reverse().map(band => `${band.from}+ → ${band.sundays} ${band.sundays === 1 ? "Sunday" : "Sundays"} + ${band.holidays} ${band.holidays === 1 ? "holiday" : "holidays"}`)).join(" · ")}. Staff who joined after the 7th, or left during the month, get working days only. Paid leave is added on top.</div>
        <div className="paid-days-holidays"><span><b>National holidays this month:</b></span>
          {holidays.map(day => <em key={day}>{dayLabel(day)}{editable && <button aria-label={`Remove ${day}`} onClick={() => setHolidays(current => current.filter(item => item !== day))}>×</button>}</em>)}
          {!holidays.length && <em className="none">none added</em>}
          {editable && <><input type="text" inputMode="numeric" maxLength={2} className="holiday-day" value={newHoliday} placeholder="Day" onChange={event => setNewHoliday(event.target.value.replace(/\D/g, ""))} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addHoliday(); } }} aria-label="Day of the month for a national holiday" /><span>of {monthName(`${loaded.year}-${String(loaded.month).padStart(2, "0")}`)}</span><button className="secondary" onClick={addHoliday}>Add holiday</button></>}
          {editable && !holidays.length && loaded.suggestedHolidays.length > 0 && <button className="secondary" onClick={() => setHolidays(loaded.suggestedHolidays)}>Use the holiday calendar ({loaded.suggestedHolidays.map(dayLabel).join(", ")})</button>}</div>
        {!holidays.length && <div className="form-hint">No holidays added: Sundays are granted but no holidays. Add the month’s national holidays, then save.</div>}
        <div className="paid-days-table">
          <div className="paid-days-table-head"><b>Table for {monthTitle}:</b> <span>{tableDraft ? "typed for this month" : "automatic (worked out from the month’s working days)"}</span>
            {editable && <span className="paid-days-table-actions">
              {!tableDraft && <button className="secondary" onClick={() => setTableDraft(toTableDraft(tableFromBands(calendar)))}>Type this month’s table</button>}
              {loaded.previousTable && <button className="secondary" onClick={() => setTableDraft(toTableDraft(loaded.previousTable!.table))}>Use {monthName(loaded.previousTable.month)}’s table</button>}
              {tableDraft && <button className="secondary" onClick={() => setTableDraft(null)}>Use the automatic table</button>}
            </span>}</div>
          {tableDraft && <>
            <div className="paid-days-table-grid">
              <span className="th">DAYS PRESENT FROM</span><span className="th">UP TO</span><span className="th">SUNDAYS GRANTED</span><span className="th">HOLIDAYS GRANTED</span><span className="th"></span>
              {tableDraft.map((row, index) => {
                const numbers = draftNumbers(tableDraft); const sorted = [...numbers].filter(item => Number.isFinite(item.from)).sort((a, b) => a.from - b.from);
                const position = sorted.findIndex(item => item.from === numbers[index].from); const end = Number.isFinite(numbers[index].from) && position >= 0 ? rowEnd(sorted, position) : null;
                return <div className="paid-days-table-row" key={index}>
                  <span><input type="number" min="0" max="31" step="0.5" value={row.from} disabled={!editable} onChange={event => editRow(index, { from: event.target.value })} aria-label={`Row ${index + 1}: days present from`} /></span>
                  <span className="muted">{Number.isFinite(numbers[index].from) ? (end === null ? "and above" : `${end}`) : ""}</span>
                  <span><input type="number" min="0" max="6" step="1" value={row.sundays} disabled={!editable} onChange={event => editRow(index, { sundays: event.target.value })} aria-label={`Row ${index + 1}: Sundays granted`} /></span>
                  <span><input type="number" min="0" max="6" step="1" value={row.holidays} disabled={!editable} onChange={event => editRow(index, { holidays: event.target.value })} aria-label={`Row ${index + 1}: holidays granted`} /></span>
                  <span>{editable && tableDraft.length > 1 && <button className="items-btn" aria-label={`Remove row ${index + 1}`} onClick={() => setTableDraft(current => current ? current.filter((_, i) => i !== index) : current)}>×</button>}</span>
                </div>;
              })}
            </div>
            {editable && <div className="paid-days-table-add"><button className="secondary" onClick={() => setTableDraft(current => current ? [...current, { from: "", sundays: "", holidays: "" }] : current)}>＋ Add a row</button>
              <label className="salary-check"><input type="checkbox" checked={copyToOthers} onChange={event => setCopyToOthers(event.target.checked)} /> Also use this table (and the national holidays, where none are added yet) for the other companies’ {monthTitle}</label></div>}
            {tableProblem && <div className="form-error">{tableProblem}</div>}
            {!tableProblem && holidays.length > 0 && activeTable && activeTable.every(row => row.holidays === 0) && <div className="form-hint">You added {holidays.length} national {holidays.length === 1 ? "holiday" : "holidays"}, but no row of the table grants a holiday, so nobody will be paid for {holidays.length === 1 ? "it" : "them"}. Enter the holidays granted in the last column.</div>}
            {!tableProblem && activeTable && activeTable.some(row => row.sundays > calendar.sundays.length) && <div className="form-hint">This month has {calendar.sundays.length} Sundays. A row that grants more is limited to {calendar.sundays.length}.</div>}
            <div className="form-hint">A row applies from its start until the next row starts, and half days count (for example 7 starts the row and 6.5 is still in the row before). People who joined after the 7th or left during the month get working days only.</div>
          </>}
        </div>
      </div>}
      <div className="salary-inputs-bar"><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Find a name or code" aria-label="Find a person" />
        <button className="primary" disabled={!editable || busy || !pending} onClick={save}>{busy ? "Saving…" : pending ? `Save inputs (${pending})` : "Save inputs"}</button></div>
      <div className={`data-table salary-inputs-table ${table ? "table-rule" : ""}`}><div className="tr th">{table
        ? <><span>PERSON</span><span>PRESENT</span><span>SUNDAYS</span><span>HOLIDAYS</span><span>PAID LEAVE</span><span>EXTRA UNPAID DAYS</span><span>PAID DAYS</span><span>LEAVE WITH WAGES (DAYS)</span><span>OVERTIME (HRS)</span><span>ADVANCE (₹)</span><span>NO SALARY</span><span>NOTE</span></>
        : <><span>PERSON</span><span>PRESENT</span><span>UNPAID</span><span>PAID LEAVE</span><span>EXTRA UNPAID DAYS</span><span>OVERTIME (HRS)</span><span>ADVANCE (₹)</span><span>NO SALARY</span><span>NOTE</span></>}</div>
        {rows.map(row => {
          const d = drafts[row.employeeId] || toDraft(row);
          const present = row.presentDays === null ? null : row.presentDays + (row.halfDays || 0) / 2;
          const pd = table ? computePaidDays({ year: loaded.year, month: loaded.month, joinDate: row.joinDate, lastWorkingDate: row.lastWorkingDate, presentDays: row.presentEquivalent, paidLeaveMarked: row.paidLeaveMarked, paidLeaveInput: Number(d.paidLeaveDays || 0), holidays, noSalary: d.noSalary, table: activeTable }) : null;
          const tooMuch = table
            ? Boolean(pd) && !d.noSalary && row.paidLeaveMarked + Number(d.paidLeaveDays || 0) > (pd?.paidLeave || 0)
            : row.unpaidDays !== null && Number(d.paidLeaveDays || 0) > row.unpaidDays && !d.noSalary;
          const warning = table ? `Only ${pd ? pd.paidLeave : 0} paid leave can be counted` : `Only ${row.unpaidDays} unpaid ${row.unpaidDays === 1 ? "day" : "days"} can be made paid`;
          const leaveCell = <span><input type="number" min="0" max="31" step="0.5" value={d.paidLeaveDays} disabled={!editable || d.noSalary} onChange={event => set(row.employeeId, { paidLeaveDays: event.target.value })} aria-label={`Paid leave for ${row.name}`} />{table && row.paidLeaveMarked > 0 && <small>{row.paidLeaveMarked} marked in attendance</small>}{tooMuch && <small className="warn">{warning}</small>}</span>;
          const extraCell = <span><input type="number" min="0" max="31" step="0.5" value={d.extraUnpaidDays} disabled={!editable || d.noSalary} onChange={event => set(row.employeeId, { extraUnpaidDays: event.target.value })} aria-label={`Extra unpaid days for ${row.name}`} /></span>;
          const rest = <>
            <span><input type="number" min="0" step="0.5" value={d.overtimeHours} disabled={!editable || d.noSalary} onChange={event => set(row.employeeId, { overtimeHours: event.target.value })} aria-label={`Overtime hours for ${row.name}`} /></span>
            <span><input type="number" min="0" step="1" value={d.advanceDeducted} disabled={!editable || d.noSalary} onChange={event => set(row.employeeId, { advanceDeducted: event.target.value })} aria-label={`Advance deducted for ${row.name}`} />{row.advanceBalance ? <small className="advance-owes">Owes {Math.round(row.advanceBalance).toLocaleString("en-IN")}</small> : null}{advanceWarnings({ balance: row.advanceBalance || 0, typed: Number(d.advanceDeducted || 0) }).map(text => <small className="advance-warn" key={text}>{text}</small>)}</span>
            <span><label className="salary-check"><input type="checkbox" checked={d.noSalary} disabled={!editable} onChange={event => set(row.employeeId, { noSalary: event.target.checked })} /> Pay nothing</label>{row.stoppedComing && <small className="warn">Stopped coming</small>}</span>
            <span><input value={d.note} maxLength={300} disabled={!editable} onChange={event => set(row.employeeId, { note: event.target.value })} placeholder="Optional" aria-label={`Note for ${row.name}`} /></span></>;
          return <div className={`tr ${d.noSalary ? "no-salary" : ""}`} key={row.employeeId}>
            <span><b>{nice(row.name)}<small>{row.code}{row.position ? ` · ${row.position}` : ""}</small></b></span>
            {table && pd
              ? <><span>{pd.presentDays}</span><span>{pd.sundaysGranted}</span><span>{pd.holidaysGranted}{!pd.eligible && !d.noSalary && <small className="warn">{pd.reason.replace(": working days only", "")}</small>}</span>{leaveCell}{extraCell}<span><b>{Math.max(0, pd.payableDays - (d.noSalary ? 0 : Math.min(Number(d.extraUnpaidDays || 0), pd.payableDays)))}</b><small>of {pd.employedDays} employed</small></span><span><input type="number" min="0" max="31" step="0.5" value={d.lwwDays} disabled={!editable || d.noSalary} onChange={event => set(row.employeeId, { lwwDays: event.target.value })} aria-label={`Leave with wages days for ${row.name}`} /></span>{rest}</>
              : <><span>{present === null ? "—" : present}</span><span>{row.unpaidDays === null ? "—" : row.unpaidDays}</span>{leaveCell}{extraCell}{rest}</>}
          </div>;
        })}
      </div>
      {!rows.length && <div className="empty-state padded">No one found.</div>}
    </>}
  </section>;
}
