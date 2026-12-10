"use client";
/* Advances: each person's running advance (what they owe, taken back from salary a little each month). Salary → Advances.
   Load the opening balances from the advance sheet, give a new advance, correct a balance, see the history.
   The monthly deduction is typed in Salary inputs (the "Advance" box); marking the month paid reduces the balance. */
/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { parseAdvanceSheet, suggestMatch, type Person, type SheetRow } from "@/lib/advance-rules";

const money = (value: unknown) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(value || 0));
const today = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const dayText = (value: unknown) => { const text = String(value || "").slice(0, 10); return text ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${text}T00:00:00Z`)) : "—"; };
const TYPE_TEXT: Record<string, string> = { opening: "Opening balance", given: "Advance given", deducted: "Deducted from salary", adjusted: "Correction" };

async function call(path: string, method: "GET" | "POST", body?: unknown) {
  const response = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(json?.error?.message || "That could not be done.");
  return json?.data;
}

function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={`modal${wide ? " advances-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-head"><div><span className="eyebrow">ADVANCES</span><h2>{title}</h2></div><button onClick={onClose} aria-label="Close">×</button></div>
      {children}
    </section>
  </div>;
}

export function AdvancesPanel({ businessHeadId, head, flash }: { businessHeadId: string; head: string; flash: (message: string) => void }) {
  const [data, setData] = useState<{ people: any[]; total: number } | null>(null); const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<"load" | "give" | { adjust: any } | { history: any } | null>(null); const [search, setSearch] = useState("");
  const [staff, setStaff] = useState<any[]>([]);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await call(`/api/advances${businessHeadId === "all" ? "" : `?businessHeadId=${encodeURIComponent(businessHeadId)}`}`, "GET")); } catch (error) { flash((error as Error).message); } finally { setLoading(false); }
  }, [businessHeadId, flash]);
  useEffect(() => { load(); }, [load]);
  // Everyone currently working, from every company this login can see (used to match names on the sheet and to pick a person).
  useEffect(() => { fetch("/api/employees").then(response => response.json()).then(json => setStaff(json?.data || [])).catch(() => setStaff([])); }, []);
  const people = useMemo<Person[]>(() => staff.map(item => ({ id: item.id, code: String(item.employee_code || ""), name: `${item.first_name || ""} ${item.last_name || ""}`.replace(/\s+/g, " ").trim(), company: item.business_head })), [staff]);
  const shown = (data?.people || []).filter(row => !search.trim() || `${row.name} ${row.employee_code}`.toLowerCase().includes(search.trim().toLowerCase()));

  return <>
    <section className="panel advances-panel">
      <div className="panel-head padded"><div><h2>Advances · {head}</h2><p>What each person still owes. You type the amount to take each month in <b>Salary inputs → Advance</b>; marking the month paid reduces the balance.</p></div>
        <div className="register-actions"><button className="secondary" onClick={() => setDialog("load")}>Load from the advance sheet</button><button className="primary" onClick={() => setDialog("give")}>＋ Give an advance</button></div></div>
      <div className="advances-summary"><div><span>People owing</span><b>{data?.people.length ?? "—"}</b></div><div><span>Total outstanding</span><b>{data ? money(data.total) : "—"}</b></div><input className="advances-search" placeholder="Find a name or code" value={search} onChange={event => setSearch(event.target.value)} /></div>
      {loading ? <div className="empty-state padded">Loading…</div> : !shown.length ? <div className="empty-state padded">{data?.people.length ? "Nobody matches that search." : "No advance is recorded yet. Use “Load from the advance sheet” to bring in the balances you keep on your sheet."}</div> :
        <div className="data-table advances-table"><div className="tr th"><span>EMPLOYEE</span><span>COMPANY</span><span>OWES NOW</span><span>LAST MOVEMENT</span><span /></div>
          {shown.map(row => <div className="tr" key={row.employee_id}><span><b>{row.name}<small>{row.employee_code}{row.status !== "active" && row.status !== "probation" ? ` · ${String(row.status).replaceAll("_", " ")}` : ""}</small></b></span><span>{row.company}</span><span><b>{money(row.balance)}</b></span><span>{dayText(row.last_date)}<small>{row.entries} {row.entries === 1 ? "entry" : "entries"}</small></span><span className="advances-actions"><button className="secondary" onClick={() => setDialog({ history: row })}>History</button><button className="secondary" onClick={() => setDialog({ adjust: row })}>Correct balance</button></span></div>)}
          <div className="tr advances-foot"><span><b>Total ({shown.length} {shown.length === 1 ? "person" : "people"})</b></span><span /><span><b>{money(shown.reduce((sum, row) => sum + row.balance, 0))}</b></span><span /><span /></div></div>}
    </section>
    {dialog === "load" && <LoadDialog people={people} onClose={() => setDialog(null)} onDone={message => { setDialog(null); flash(message); load(); }} />}
    {dialog === "give" && <GiveDialog people={people} onClose={() => setDialog(null)} onDone={message => { setDialog(null); flash(message); load(); }} />}
    {dialog && typeof dialog === "object" && "adjust" in dialog && <AdjustDialog row={dialog.adjust} onClose={() => setDialog(null)} onDone={message => { setDialog(null); flash(message); load(); }} />}
    {dialog && typeof dialog === "object" && "history" in dialog && <HistoryDialog row={dialog.history} onClose={() => setDialog(null)} />}
  </>;
}

function PersonSelect({ people, value, onChange, suggested = [] }: { people: Person[]; value: string; onChange: (id: string) => void; suggested?: string[] }) {
  const top = suggested.map(id => people.find(person => person.id === id)).filter(Boolean) as Person[];
  const rest = people.filter(person => !suggested.includes(person.id)).sort((a, b) => (a.company || "").localeCompare(b.company || "") || a.name.localeCompare(b.name));
  return <select value={value} onChange={event => onChange(event.target.value)}>
    <option value="">— choose a person —</option>
    {top.length > 0 && <optgroup label="Likely">{top.map(person => <option key={person.id} value={person.id}>{person.name} ({person.code}) · {person.company}</option>)}</optgroup>}
    <optgroup label="Everyone">{rest.map(person => <option key={person.id} value={person.id}>{person.name} ({person.code}) · {person.company}</option>)}</optgroup>
  </select>;
}

type Line = SheetRow & { employeeId: string; level: string; suggested: string[]; skip: boolean };
function LoadDialog({ people, onClose, onDone }: { people: Person[]; onClose: () => void; onDone: (message: string) => void }) {
  const [text, setText] = useState(""); const [lines, setLines] = useState<Line[] | null>(null); const [stated, setStated] = useState<{ total: number | null; count: number | null }>({ total: null, count: null });
  const [entryDate, setEntryDate] = useState(today()); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  function check() {
    setError("");
    const parsed = parseAdvanceSheet(text);
    if (!parsed.rows.length) { setError("No names with amounts were found. Paste the list again (Ctrl+A, Ctrl+C on the advance sheet, then Ctrl+V here)."); return; }
    setStated({ total: parsed.statedTotal, count: parsed.statedCount });
    setLines(parsed.rows.map(row => { const match = suggestMatch(row.sourceName, people); return { ...row, suggested: match.candidates.map(item => item.id), level: match.level, employeeId: match.level === "exact" || match.level === "likely" ? match.candidates[0].id : "", skip: false }; }));
  }
  const chosen = (lines || []).filter(line => !line.skip && line.employeeId);
  const sum = (items: Line[]) => Math.round(items.reduce((total, line) => total + line.amount, 0) * 100) / 100;
  const dup = chosen.length !== new Set(chosen.map(line => line.employeeId)).size;
  const open = (lines || []).filter(line => !line.skip && !line.employeeId).length;
  async function save() {
    setBusy(true); setError("");
    try { const result = await call("/api/advances/import", "POST", { entryDate, rows: chosen.map(line => ({ employeeId: line.employeeId, amount: line.amount, sourceRef: line.sourceCode || undefined, sourceName: line.sourceName })) }); onDone(`${result.added} balances loaded, ${money(result.total)} in all.`); }
    catch (problem) { setError((problem as Error).message); setBusy(false); }
  }
  return <Dialog title="Load the advance sheet" onClose={onClose} wide>
    {!lines ? <div className="form-grid">
      <label className="span-two">Paste the list from your advance sheet (name, code and the amount outstanding; one line per person)<textarea rows={10} value={text} onChange={event => setText(event.target.value)} placeholder={"Gurcharan Singh Temp  IMP-005  -  active  ₹2,00,000.00\nAshok Kumar  IMP-031  -  active  ₹50,000.00"} /></label>
      <div className="form-hint span-two">The codes on the sheet (IMP-…) are not staff codes, so people are matched by name. You will check every match before anything is saved.</div>
      {error && <div className="form-error span-two">{error}</div>}
      <div className="modal-actions span-two"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={!text.trim()} onClick={check}>Check the list</button></div>
    </div> : <div className="advances-load">
      <div className="advances-load-sum"><span><b>{lines.length}</b> lines · {money(sum(lines))}</span>{stated.total !== null && <span className={Math.abs(stated.total - sum(lines)) < 0.5 ? "ok" : "bad"}>{Math.abs(stated.total - sum(lines)) < 0.5 ? `✓ matches the sheet's total ${money(stated.total)}` : `✗ the sheet says ${money(stated.total)}, the lines add to ${money(sum(lines))}`}</span>}{stated.count !== null && <span className={stated.count === lines.length ? "ok" : "bad"}>{stated.count === lines.length ? `✓ ${stated.count} accounts` : `✗ the sheet says ${stated.count} accounts, ${lines.length} were read`}</span>}</div>
      <div className="advances-lines">
        <div className="tr th"><span>ON THE SHEET</span><span>AMOUNT</span><span>MATCH TO</span><span>SKIP</span></div>
        {lines.map((line, index) => <div className={`tr${line.skip ? " skipped" : ""}`} key={index}>
          <span><b>{line.sourceName}<small>{line.sourceCode || "no code"}</small></b></span><span>{money(line.amount)}</span>
          <span><PersonSelect people={people} value={line.employeeId} suggested={line.suggested} onChange={id => setLines(current => current && current.map((item, at) => at === index ? { ...item, employeeId: id } : item))} />{line.level === "exact" && line.employeeId ? <small className="ok">same name</small> : line.level === "likely" && line.employeeId ? <small className="warn">close name, please check</small> : !line.employeeId && !line.skip ? <small className="bad">choose the person</small> : null}</span>
          <span><input type="checkbox" checked={line.skip} onChange={event => setLines(current => current && current.map((item, at) => at === index ? { ...item, skip: event.target.checked } : item))} aria-label={`Skip ${line.sourceName}`} /></span></div>)}
      </div>
      <label className="advances-date">Balances as on <input type="date" value={entryDate} max={today()} onChange={event => setEntryDate(event.target.value)} /></label>
      {dup && <div className="form-error">Two lines are matched to the same person. Match each line to a different person, or skip one.</div>}
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={() => setLines(null)}>Back</button><button type="button" className="primary" disabled={busy || !chosen.length || dup || open > 0} onClick={save}>{busy ? "Saving…" : open ? `${open} still to match` : `Load ${chosen.length} balances (${money(sum(chosen))})`}</button></div>
    </div>}
  </Dialog>;
}

function GiveDialog({ people, onClose, onDone }: { people: Person[]; onClose: () => void; onDone: (message: string) => void }) {
  const [employeeId, setEmployeeId] = useState(""); const [amount, setAmount] = useState(""); const [entryDate, setEntryDate] = useState(today()); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) { event.preventDefault(); setBusy(true); setError(""); try { await call("/api/advances", "POST", { employeeId, amount: Number(amount), entryDate, note }); onDone("Advance recorded."); } catch (problem) { setError((problem as Error).message); setBusy(false); } }
  return <Dialog title="Give an advance" onClose={onClose}><form className="form-grid" onSubmit={submit}>
    <label className="span-two">Person<PersonSelect people={people} value={employeeId} onChange={setEmployeeId} /></label>
    <label>Amount (₹)<input type="number" min="1" step="1" value={amount} onChange={event => setAmount(event.target.value)} required /></label>
    <label>Date given<input type="date" max={today()} value={entryDate} onChange={event => setEntryDate(event.target.value)} required /></label>
    <label className="span-two">Note (optional)<input value={note} onChange={event => setNote(event.target.value)} maxLength={300} /></label>
    {error && <div className="form-error span-two">{error}</div>}
    <div className="modal-actions span-two"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !employeeId || !Number(amount)}>{busy ? "Saving…" : "Save"}</button></div>
  </form></Dialog>;
}

function AdjustDialog({ row, onClose, onDone }: { row: any; onClose: () => void; onDone: (message: string) => void }) {
  const [balance, setBalance] = useState(String(row.balance)); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) { event.preventDefault(); setBusy(true); setError(""); try { await call("/api/advances/adjust", "POST", { employeeId: row.employee_id, newBalance: Number(balance), reason }); onDone("Balance corrected."); } catch (problem) { setError((problem as Error).message); setBusy(false); } }
  return <Dialog title={`Correct the balance · ${row.name}`} onClose={onClose}><form className="form-grid" onSubmit={submit}>
    <div className="form-hint span-two">Now: <b>{money(row.balance)}</b>. Type the balance it should be. The change is saved as a correction with your reason; nothing is overwritten.</div>
    <label>Balance should be (₹)<input type="number" min="0" step="1" value={balance} onChange={event => setBalance(event.target.value)} required /></label>
    <label className="span-two">Reason<input value={reason} onChange={event => setReason(event.target.value)} minLength={3} maxLength={300} required placeholder="For example: cash repaid on 5 Dec" /></label>
    {error && <div className="form-error span-two">{error}</div>}
    <div className="modal-actions span-two"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || reason.trim().length < 3 || Number(balance) === Number(row.balance)}>{busy ? "Saving…" : "Save correction"}</button></div>
  </form></Dialog>;
}

function HistoryDialog({ row, onClose }: { row: any; onClose: () => void }) {
  const [history, setHistory] = useState<any>(null); const [error, setError] = useState("");
  useEffect(() => { call(`/api/advances/${row.employee_id}`, "GET").then(setHistory).catch(problem => setError((problem as Error).message)); }, [row.employee_id]);
  return <Dialog title={`History · ${row.name}`} onClose={onClose} wide>
    {error && <div className="form-error">{error}</div>}{!history && !error && <div className="empty-state padded">Loading…</div>}
    {history && <div className="advances-history"><div className="form-hint">Owes now: <b>{money(history.balance)}</b></div>
      <div className="tr th"><span>DATE</span><span>WHAT</span><span>AMOUNT</span><span>BALANCE AFTER</span></div>
      {history.entries.map((entry: any) => <div className="tr" key={entry.id}><span>{dayText(entry.entry_date)}</span><span>{TYPE_TEXT[entry.entry_type] || entry.entry_type}{entry.period_month ? ` (${String(entry.period_month).slice(0, 7)} salary)` : ""}<small>{entry.note || ""}{entry.by_name ? ` · ${entry.by_name}` : ""}</small></span><span className={entry.amount < 0 ? "advance-minus" : ""}>{entry.amount < 0 ? "−" : "+"}{money(Math.abs(entry.amount))}</span><span>{money(entry.balanceAfter)}</span></div>)}</div>}
  </Dialog>;
}
