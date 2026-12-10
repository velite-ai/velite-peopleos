"use client";
/* Leave with Wages record: days given to each person in a financial year (April to March), month by month. Salary → LWW record. */
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useState } from "react";
import { financialYearOf } from "@/lib/payroll-input-rules";

type Person = { employeeId: string; code: string; name: string; months: Record<string, { days: number; amount: number; status: string }>; totalDays: number; totalAmount: number };
type Data = { company: string; fy: number; label: string; months: string[]; people: Person[]; totalDays: number; totalAmount: number; monthTotals: Record<string, { days: number; amount: number }> };
const money = (value: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value);
const monthName = (month: string) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const days = (value: number) => (Math.round(value * 2) / 2).toString();
const cell = (value: string | number) => { const text = String(value); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };

export function LwwRecord({ businessHeadId, head, flash }: { businessHeadId: string; head: string; flash: (message: string) => void }) {
  const [fy, setFy] = useState(() => financialYearOf(new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7)));
  const [data, setData] = useState<Data | null>(null); const [loading, setLoading] = useState(false);
  const one = businessHeadId && businessHeadId !== "all";
  const load = useCallback(async () => {
    if (!one) { setData(null); return; }
    setLoading(true);
    try {
      const response = await fetch(`/api/payroll/lww?businessHeadId=${encodeURIComponent(businessHeadId)}&fy=${fy}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error?.message || "Could not load the record.");
      setData(body.data);
    } catch (error) { setData(null); flash((error as Error).message); } finally { setLoading(false); }
  }, [businessHeadId, fy, one, flash]);
  useEffect(() => { load(); }, [load]);

  function download() {
    if (!data) return;
    const lines = [["Staff code", "Name", ...data.months.map(monthName), "Total days", "Total amount"].map(cell).join(",")];
    for (const p of data.people) lines.push([p.code, p.name, ...data.months.map(m => p.months[m]?.days ?? ""), p.totalDays, p.totalAmount].map(cell).join(","));
    lines.push(["", "Total", ...data.months.map(m => data.monthTotals[m].days || ""), data.totalDays, data.totalAmount].map(cell).join(","));
    const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    link.download = `leave-with-wages-${head.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${data.label}.csv`; link.click(); URL.revokeObjectURL(link.href);
  }

  return <section className="panel table-panel lww-record">
    <div className="panel-head padded"><div><h2>Leave with Wages record{data ? ` · ${data.company}` : ""}</h2><p>Days of Leave with Wages given in the financial year (April to March), month by month. Counted once a month is calculated; the days are typed in Salary inputs.</p></div>
      <div className="register-actions"><label className="guide-field">Financial year <select value={fy} onChange={event => setFy(Number(event.target.value))}>{[fy, fy - 1, fy - 2, fy - 3].filter((v, i, a) => a.indexOf(v) === i && v >= 2020).sort((a, b) => b - a).map(year => <option key={year} value={year}>{year}-{String(year + 1).slice(2)}</option>)}</select></label>
        <button className="secondary" disabled={!data?.people.length} onClick={download}>Download for Excel</button></div></div>
    {!one && <div className="empty-state padded">Choose one company in the left menu to see its Leave with Wages record.</div>}
    {one && loading && !data && <div className="empty-state padded">Loading…</div>}
    {one && data && <div className="lww-scroll"><table className="lww-table">
      <thead><tr><th>Employee</th>{data.months.map(m => <th key={m} className="num">{monthName(m)}</th>)}<th className="num">Total days</th><th className="num">Total amount (₹)</th></tr></thead>
      <tbody>{data.people.map(p => <tr key={p.employeeId}><td><b>{p.name}</b><small>{p.code}</small></td>{data.months.map(m => <td key={m} className="num" title={p.months[m] ? `${money(p.months[m].amount)} rupees · month ${p.months[m].status}` : undefined}>{p.months[m] ? days(p.months[m].days) : "—"}</td>)}<td className="num"><b>{days(p.totalDays)}</b></td><td className="num"><b>{money(p.totalAmount)}</b></td></tr>)}
        {!data.people.length && <tr><td colSpan={data.months.length + 3} className="empty-state">No Leave with Wages given in {data.label} yet.</td></tr>}</tbody>
      {data.people.length > 0 && <tfoot><tr><td>Total ({data.people.length} people)</td>{data.months.map(m => <td key={m} className="num">{data.monthTotals[m].days ? days(data.monthTotals[m].days) : "—"}</td>)}<td className="num">{days(data.totalDays)}</td><td className="num">{money(data.totalAmount)}</td></tr></tfoot>}
    </table></div>}
  </section>;
}
