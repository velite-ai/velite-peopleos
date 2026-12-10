// Reads the outsourced agency's monthly "Payment of salary register / wages register" (Velite Healthcare, Velite Pharmaceuticals) from the text runs of
// the PDF (lib/pdf-text.mjs) and compares each person with the app's own salary calculation. The sheet stays the final authority:
// nothing here changes any pay, it only lists where the two differ. Plain JavaScript so the app and the tests share it (CLAUDE.md section 54).
//
// Layout (A4 landscape, one box per person; x to the right, y downwards, in points). Columns are found by where a number ENDS:
//   rate: basic ~287, HRA/CA/OA ~332, monthly total ("GRAND TOTAL" of the box) ~375 · days ~401 · earned wages ~458, earned HRA/CA/OA ~504
//   ESI (line 1) / EPF (line 2) ~598 · advance (line 1) / labour welfare fund (line 3) ~676 · total dues (line 1), total deductions (line 2), net (last) ~735
const num = text => /^\d+(\.\d+)?$/.test(text);
const money = value => Math.round(Number(value) * 100) / 100;
const cents = value => Math.round(Number(value) * 100);

// Splits a run into words, each with its own right edge.
function words(run, width) {
  const out = []; const re = /\S+/g; let match;
  while ((match = re.exec(run.text))) {
    const before = width(run.text.slice(0, match.index), run.size);
    out.push({ text: match[0], x: run.x + before, end: run.x + before + width(match[0], run.size), y: run.y, size: run.size });
  }
  return out;
}

const COLUMN = [
  ["basic", 270, 300], ["rateHra", 310, 345], ["monthly", 352, 395], ["days", 385, 420],
  ["wages", 430, 480], ["earnedHra", 481, 530], ["esiEpf", 565, 625], ["advanceLwf", 648, 700], ["total", 701, 760],
];
const columnOf = word => { if (!num(word.text)) return null; const hit = COLUMN.filter(([, from, to]) => word.end > from && word.end <= to); return hit.length ? hit[0][0] : null; };

/** textWidth is passed in (lib/pdf-text.mjs) so this file has no imports. */
export function parseAgencySheet(pages, textWidth) {
  const rows = []; const printed = []; const problems = [];
  let section = 0; let lastSerial = 0;
  for (const [pageIndex, page] of pages.entries()) {
    const all = page.runs.flatMap(run => words(run, textWidth));
    const labels = page.runs.filter(run => run.text.trim() === "GRAND TOTAL" && run.size < 7).sort((a, b) => a.y - b.y);
    const serials = all.filter(word => num(word.text) && !word.text.includes(".") && word.size >= 7.5 && word.end < 45).sort((a, b) => a.y - b.y);
    for (const label of labels) {
      // the serial number whose box ends at this label
      const serial = [...serials].reverse().find(word => word.y < label.y && label.y - word.y < 60);
      if (!serial) continue;
      const top = serial.y - 19, bottom = label.y + 8;
      const inBox = all.filter(word => word.y > top && word.y <= bottom);
      const n = Number(serial.text);
      if (n === 1 && lastSerial > 1) section++;
      lastSerial = n;
      const total = inBox.filter(word => columnOf(word) === "total").sort((a, b) => a.y - b.y);
      if (total.length < 3) { problems.push(`Page ${pageIndex + 1}, number ${n}: the totals could not be read`); continue; }
      const y1 = total[0].y;
      const near = (word, offset, slack = 5) => Math.abs(word.y - (y1 + offset)) <= slack;
      const col = name => inBox.filter(word => columnOf(word) === name).sort((a, b) => a.y - b.y);
      const code = inBox.filter(word => num(word.text) && !word.text.includes(".") && word.x >= 220 && word.end <= 262 && word.size >= 7.5 && word.y < y1 + 30 && word !== serial).sort((a, b) => a.y - b.y)[0];
      const dates = inBox.filter(word => /^\d{2}\/\d{2}\/\d{4}$/.test(word.text) && word.x < 160).sort((a, b) => a.x - b.x);
      const labelsLeft = page.runs.filter(run => run.x < 150 && run.size > 6.5 && run.size < 7.6 && run.y > top && run.y <= bottom && !/^\d+$/.test(run.text.trim())).sort((a, b) => a.y - b.y).map(run => run.text.trim()).filter(text => text && !/^\d{2}\/\d{2}\/\d{4}$/.test(text));
      const esiEpf = col("esiEpf"); const advLwf = col("advanceLwf");
      rows.push({
        page: pageIndex + 1, section: section === 0 ? "salary" : "wages", serial: n,
        code: code ? code.text : "", name: labelsLeft[0] || "", guardian: labelsLeft[1] || "", position: labelsLeft[2] || "", department: labelsLeft[3] || "",
        joined: dates[0]?.text || "",
        days: money(col("days")[0]?.text || 0), basic: money(col("basic")[0]?.text || 0), monthly: money(col("monthly")[0]?.text || 0),
        wages: money(col("wages").find(word => near(word, 0))?.text || 0),
        earnedHra: money(col("earnedHra").find(word => near(word, 1, 6))?.text || 0), earnedCa: money(col("earnedHra").find(word => near(word, 13))?.text || 0), earnedOa: money(col("earnedHra").find(word => near(word, 27, 6))?.text || 0),
        esi: money(esiEpf.find(word => near(word, 0))?.text || 0), epf: money(esiEpf.find(word => near(word, 13))?.text || 0),
        advance: money(advLwf.find(word => near(word, 0))?.text || 0), lwf: money(advLwf.find(word => near(word, 27, 6))?.text || 0),
        dues: money(total[0].text), deductions: money(total[1].text), net: money(total[total.length - 1].text),
      });
    }
    // the printed "GRAND TOTAL :" of a register (last box of its last page)
    const grand = page.runs.find(run => /^GRAND TOTAL\s*:/.test(run.text.trim()) && run.size >= 7.5);
    if (grand) {
      const box = all.filter(word => word.y >= grand.y - 8 && word.y <= grand.y + 60);
      const total = box.filter(word => columnOf(word) === "total").sort((a, b) => a.y - b.y);
      const esiEpf = box.filter(word => columnOf(word) === "esiEpf").sort((a, b) => a.y - b.y);
      const advLwf = box.filter(word => columnOf(word) === "advanceLwf").sort((a, b) => a.y - b.y);
      if (total.length >= 3) printed.push({ section: section === 0 ? "salary" : "wages", wages: money(box.find(word => columnOf(word) === "wages")?.text || 0), esi: money(esiEpf[0]?.text || 0), epf: money(esiEpf[1]?.text || 0), dues: money(total[0].text), deductions: money(total[1].text), net: money(total[total.length - 1].text), advanceLwf: advLwf.map(word => money(word.text)) });
    }
  }
  return { rows, printed, problems };
}

/** Do the people add up to what the register prints? Returns a list of plain sentences about anything that does not. */
export function checkAgencySheet(parsed) {
  const issues = [...parsed.problems];
  for (const printed of parsed.printed) {
    const part = parsed.rows.filter(row => row.section === printed.section);
    const add = key => part.reduce((sum, row) => sum + cents(row[key]), 0);
    for (const [key, label] of [["dues", "total dues"], ["deductions", "total deductions"], ["net", "net payable"]]) {
      if (add(key) !== cents(printed[key])) issues.push(`The ${printed.section} register prints ${label} ${printed[key]}, but the people add up to ${add(key) / 100}.`);
    }
  }
  const codes = parsed.rows.map(row => row.code);
  if (new Set(codes).size !== codes.length) issues.push("A staff code appears twice in the sheet.");
  for (const row of parsed.rows) {
    if (!row.code) issues.push(`Page ${row.page}, number ${row.serial} (${row.name || "no name"}): no staff code was found.`);
    if (cents(row.dues) - cents(row.deductions) !== cents(row.net)) issues.push(`${row.name} (${row.code}): total dues less deductions does not equal net payable.`);
  }
  if (!parsed.rows.length) issues.push("No people could be read from this file. Is it the agency's salary register PDF?");
  return issues;
}

// ---- comparing the sheet with the app's own calculation ----------------------------------------------------------------------------------

/** A link value meaning "this person on the sheet is not paid through the app: leave them out". */
export const SKIP = "__skip__";
const keyCode = code => String(code || "").replace(/\D/g, "").replace(/^0+/, "");
const keyName = name => String(name || "").toUpperCase().replace(/[^A-Z]/g, "");
const FIELDS = [
  ["days", "Days paid", "days"], ["dues", "Total dues (gross)", "gross"], ["epf", "PF", "pf"], ["esi", "ESI", "esi"],
  ["lwf", "Labour welfare fund", "lwf"], ["advance", "Advance", "advance"], ["deductions", "Total deductions", "deductions"], ["net", "Net payable", "net"],
];

/**
 * sheetRows: from parseAgencySheet. appRows: [{ code, name, days, gross, pf, esi, lwf, advance, deductions, net }] for the same company and month.
 * A person is matched by staff code (leading zeros ignored), else by name. A figure "differs" when it is a rupee (or, for days, a hundredth of a day) or more apart.
 */
export function compareAgency(sheetRows, appRows, links = {}) {
  const byCode = new Map(); const byName = new Map();
  for (const row of appRows) { if (keyCode(row.code)) byCode.set(keyCode(row.code), row); const k = keyName(row.name); if (k && !byName.has(k)) byName.set(k, row); }
  const used = new Set(); const people = [];
  for (const sheet of sheetRows) {
    // a link chosen by the user (sheet code -> staff code in the app) wins over matching by code or name
    if (links && links[sheet.code] === SKIP) { people.push({ status: "skipped", code: sheet.code, name: sheet.name, section: sheet.section, sheetNet: sheet.net, appNet: null, diffs: [] }); continue; }
    const linked = links && links[sheet.code] ? appRows.find(row => row.code === links[sheet.code]) : undefined;
    let app = linked || byCode.get(keyCode(sheet.code));
    if (app && used.has(app)) app = undefined;
    if (!app && !linked) { const byN = byName.get(keyName(sheet.name)); if (byN && !used.has(byN)) app = byN; }
    if (!app) { people.push({ status: "only_sheet", code: sheet.code, name: sheet.name, section: sheet.section, sheetNet: sheet.net, appNet: null, diffs: [] }); continue; }
    used.add(app);
    const diffs = [];
    for (const [sheetKey, label, appKey] of FIELDS) {
      const s = Number(sheet[sheetKey] || 0), a = Number(app[appKey] || 0);
      const gap = Math.round((a - s) * 100) / 100;
      const limit = sheetKey === "days" ? 0.009 : 0.99;
      if (Math.abs(gap) > limit) diffs.push({ field: sheetKey, label, sheet: s, app: a, diff: gap });
    }
    people.push({ status: diffs.length ? "different" : "same", linked: Boolean(linked), code: sheet.code, name: sheet.name, section: sheet.section, appCode: app.code, appName: app.name, sheetNet: sheet.net, appNet: Number(app.net || 0), diffs });
  }
  for (const app of appRows) if (!used.has(app)) people.push({ status: "only_app", code: app.code, name: app.name, section: "", sheetNet: null, appNet: Number(app.net || 0), diffs: [] });
  const count = status => people.filter(person => person.status === status).length;
  const sheetNet = Math.round(sheetRows.filter(row => !links || links[row.code] !== SKIP).reduce((sum, row) => sum + cents(row.net), 0)) / 100;
  const appNet = Math.round(appRows.reduce((sum, row) => sum + cents(row.net || 0), 0)) / 100;
  return { people, summary: { sheetPeople: sheetRows.length, appPeople: appRows.length, same: count("same"), different: count("different"), onlySheet: count("only_sheet"), onlyApp: count("only_app"), skipped: count("skipped"), sheetNet, appNet, netGap: Math.round((appNet - sheetNet) * 100) / 100 } };
}

// ---- adopting the sheet: set one person's saved calculation to the agency's figures --------------------------------------------------------

const rupee = value => Math.round(Number(value || 0));
const lineSum = (lines, category) => lines.filter(line => line.category === category).reduce((sum, line) => sum + Number(line.amount || 0), 0);

/**
 * Sets one saved salary result to the agency sheet's figures, head by head (the sheet is the final authority):
 *   earned basic = the sheet's earned wages, allowances = the sheet's earned HRA + CA + OA, anything else in the sheet's total dues = "Other earnings (agency sheet)";
 *   PF, ESI, labour welfare fund, advance = the sheet's, anything else in its total deductions = "Other deductions";
 *   employer PF / ESI are worked out again from the sheet's earned wages (8.33% pension, balance to PF; ESI 3.25%); the employer welfare fund line is kept.
 * result: { payable_days, calendar_days, gross_earnings, deductions, net_pay, employer_cost, calculation_trace }  ->  the same shape, ready to save.
 * The app's own figures are kept in provenance.agencySheet.before so the change can be audited (and are not overwritten if the sheet is applied again).
 */
export function adoptSheetRow(result, sheet, info = {}) {
  const trace = JSON.parse(JSON.stringify(result.calculation_trace || {}));
  const oldLines = Array.isArray(trace.lines) ? trace.lines : [];
  const context = trace.context || {};
  const provenance = trace.provenance || {};
  const before = provenance.agencySheet?.before || { payableDays: Number(result.payable_days), gross: Number(result.gross_earnings), deductions: Number(result.deductions), net: Number(result.net_pay), employerCost: Number(result.employer_cost) };
  const get = code => oldLines.find(line => line.code === code);
  const calendarDays = Number(result.calendar_days);
  const days = Number(sheet.days);

  const dues = rupee(sheet.dues);
  const wages = Math.min(rupee(sheet.wages), dues);
  const allowances = Math.max(0, Math.min(rupee(sheet.earnedHra) + rupee(sheet.earnedCa) + rupee(sheet.earnedOa), dues - wages));
  const otherEarnings = Math.max(0, dues - wages - allowances);
  const deductionTotal = rupee(sheet.deductions);
  const pf = rupee(sheet.epf), esi = rupee(sheet.esi), lwf = rupee(sheet.lwf), advance = rupee(sheet.advance);
  const otherDeductions = Math.max(0, deductionTotal - pf - esi - lwf - advance);
  const eps = pf > 0 ? Math.round(wages * 0.0833) : 0;
  const epfEmployer = pf > 0 ? Math.max(0, pf - eps) : 0;
  const esiEmployer = esi > 0 ? Math.round(wages * 0.0325) : 0;

  const wanted = [
    ["EARNED_BASIC", "Earned basic", "earning", wages], ["EARNED_ALLOWANCES", "Earned allowances", "earning", allowances], ["OVERTIME_PAY", "Overtime pay", "earning", 0],
    ["AGENCY_OTHER_EARNINGS", "Other earnings (agency sheet)", "earning", otherEarnings],
    ["ADVANCE_RECOVERY", "Advance adjusted", "deduction", advance], ["OTHER_DEDUCTIONS", "Other deductions", "deduction", otherDeductions],
    ["PF_EMPLOYEE", "Provident fund (employee)", "deduction", pf], ["ESI_EMPLOYEE", "ESI (employee)", "deduction", esi], ["LWF_EMPLOYEE", "Labour welfare fund (employee)", "deduction", lwf],
    ["PF_EMPLOYER_EPS", "Pension share of employer PF", "employer_contribution", eps], ["PF_EMPLOYER_EPF", "Provident fund share of employer PF", "employer_contribution", epfEmployer], ["ESI_EMPLOYER", "ESI (employer)", "employer_contribution", esiEmployer],
  ];
  // Keep only the day-count lines and the employer welfare fund; every earning and deduction line is rebuilt from the sheet's heads.
  const lines = oldLines.filter(line => line.category === "calculation" || line.code === "LWF_EMPLOYER").map(line => line.code === "PAYABLE_DAYS" ? { ...line, amount: days } : { ...line });
  for (const [code, name, category, amount] of wanted) {
    const existing = get(code);
    if (existing || amount > 0) lines.push({ ...(existing || { inputs: [] }), code, name: existing?.name || name, category, amount });
  }
  const gross = lineSum(lines, "earning") + lineSum(lines, "reimbursement");
  const deductions = lineSum(lines, "deduction");
  const employer = lineSum(lines, "employer_contribution");
  const net = Math.max(0, gross - deductions);

  const ledgerBalance = Number(context.ADVANCE_LEDGER_BALANCE || 0);
  const ledger = Math.min(advance, ledgerBalance);
  const newContext = {
    ...context, PAYABLE_DAYS: days, UNPAID_DAYS: Math.max(0, calendarDays - days), EARNED_BASIC: wages, EARNED_ALLOWANCES: allowances, OVERTIME_PAY: 0,
    PF_EMPLOYEE: pf, ESI_EMPLOYEE: esi, LWF_EMPLOYEE: lwf, ADVANCE_RECOVERY: advance, OTHER_DEDUCTIONS: otherDeductions,
    ADVANCE_ADJUSTED: advance, ADVANCE_FROM_INPUT: advance - ledger, ADVANCE_LEDGER_DEDUCTED: ledger,
  };
  const out = {
    payable_days: days, absent_days: Math.max(0, calendarDays - days), gross_earnings: gross, deductions, net_pay: net, employer_cost: gross + employer,
    calculation_trace: { ...trace, lines, context: newContext, grossEarnings: gross, deductions, netPay: net, employerContributions: employer, employerCost: gross + employer,
      provenance: { ...provenance, agencySheet: { adopted: true, appliedAt: info.appliedAt || null, file: info.file || null, section: sheet.section, serial: sheet.serial, sheetCode: sheet.code, before, sheet: { days, dues, deductions: deductionTotal, net: Number(sheet.net) } } } },
  };
  return out;
}
