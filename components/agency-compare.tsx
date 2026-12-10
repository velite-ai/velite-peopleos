"use client";
/* Agency sheet check (Velite Healthcare, Velite Pharmaceuticals): upload the outsourced agency's salary + wages register (PDF) and see, person by person,
   where it differs from the app's calculation. The sheet is the final authority; nothing is saved and no pay is changed. Shown in the Salary guide. */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState } from "react";

const money = (value: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${money(Math.abs(value))}`;
const cell = (value: string | number) => { const text = String(value); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };

export function AgencyCompare({ periodId, company, month, flash }: { periodId: string; company: string; month: string; flash: (message: string) => void }) {
  const [busy, setBusy] = useState(false); const [data, setData] = useState<any>(null); const [fileName, setFileName] = useState("");

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true); setData(null); setFileName(file.name);
    try {
      const form = new FormData(); form.set("payrollPeriodId", periodId); form.set("file", file);
      const response = await fetch("/api/payroll/agency-compare", { method: "POST", body: form });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error?.message || "The sheet could not be compared.");
      setData(body.data);
    } catch (error) { flash((error as Error).message); } finally { setBusy(false); }
  }

  function download() {
    if (!data) return;
    const lines = [["Staff code", "Name", "Register", "Result", "Item", "Agency sheet", "App", "App minus sheet"].map(cell).join(",")];
    for (const person of data.people) {
      if (person.status === "different") for (const diff of person.diffs) lines.push([person.code, person.name, person.section, "Differs", diff.label, diff.sheet, diff.app, diff.diff].map(cell).join(","));
      else lines.push([person.code, person.name, person.section, person.status === "same" ? "Same" : person.status === "only_sheet" ? "Only on the sheet" : "Only in the app", "Net payable", person.sheetNet ?? "", person.appNet ?? "", ""].map(cell).join(","));
    }
    const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    link.download = `agency-sheet-check-${company.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${month}.csv`; link.click(); URL.revokeObjectURL(link.href);
  }

  const summary = data?.summary;
  const different = (data?.people || []).filter((person: any) => person.status === "different");
  const onlySheet = (data?.people || []).filter((person: any) => person.status === "only_sheet");
  const onlyApp = (data?.people || []).filter((person: any) => person.status === "only_app");
  return <div className="agency-compare">
    <p><b>Check against the agency&apos;s sheet.</b> Upload the agency&apos;s salary + wages register for {company} (PDF). The app shows where its calculation differs, person by person. The sheet stays the final authority; nothing is saved and no pay changes.</p>
    <label className="agency-upload"><input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={event => { upload(event.target.files?.[0]); event.target.value = ""; }} /><span className="secondary">{busy ? "Reading the sheet…" : data ? "Upload another sheet" : "Choose the agency's PDF"}</span></label>
    {fileName && <small className="agency-file">{fileName}</small>}
    {data && <>
      {data.issues.length > 0 && <div className="guide-warn"><b>Please check the sheet first:</b><ul>{data.issues.slice(0, 8).map((text: string) => <li key={text}>{text}</li>)}</ul></div>}
      <p className={different.length || onlySheet.length || onlyApp.length ? "guide-warn" : "guide-ok"}>
        <b>{summary.same} of {summary.sheetPeople} people match the sheet exactly</b>{different.length ? `, ${different.length} differ` : ""}{onlySheet.length ? `, ${onlySheet.length} only on the sheet` : ""}{onlyApp.length ? `, ${onlyApp.length} only in the app` : ""}.
        {" "}Net payable: sheet ₹{money(summary.sheetNet)} · app ₹{money(summary.appNet)} ({summary.netGap === 0 ? "same" : `app is ${signed(summary.netGap)}`}).</p>
      {different.length > 0 && <div className="agency-table"><div className="tr th"><span>PERSON</span><span>ITEM</span><span>SHEET</span><span>APP</span><span>DIFFERENCE</span></div>
        {different.flatMap((person: any) => person.diffs.map((diff: any, index: number) => <div className="tr" key={`${person.code}-${diff.field}`}><span>{index === 0 ? <b>{person.name}<small>{person.code}{person.section === "wages" ? " · wages register" : ""}</small></b> : ""}</span><span>{diff.label}</span><span>{money(diff.sheet)}</span><span>{money(diff.app)}</span><span className={diff.diff < 0 ? "advance-minus" : ""}>{signed(diff.diff)}</span></div>))}</div>}
      {onlySheet.length > 0 && <p className="guide-warn"><b>On the sheet but not found in the app:</b> {onlySheet.map((person: any) => `${person.name} (${person.code})`).join(", ")}. They may be filed under a different staff code or name, or left out of this month&apos;s calculation.</p>}
      {onlyApp.length > 0 && <p className="guide-warn"><b>In the app but not on the sheet:</b> {onlyApp.map((person: any) => `${person.name} (${person.code})`).join(", ")}.</p>}
      <div className="guide-actions"><button className="secondary" onClick={download}>Download differences (Excel)</button></div>
    </>}
  </div>;
}
