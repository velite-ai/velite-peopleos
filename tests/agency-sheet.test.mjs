import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfText, textWidth } from "../lib/pdf-text.mjs";
import { adoptSheetRow, checkAgencySheet, compareAgency, parseAgencySheet, SKIP } from "../lib/agency-sheet-rules.mjs";

// A tiny made-up PDF (one page turned 90 degrees, plain text stream) to prove the reader finds text and positions, including a jump inside a TJ array.
function tinyPdf(stream, extra = "") {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /Rotate 90 /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${extra}>>`,
  ];
  let out = "%PDF-1.4\n"; objects.forEach((body, index) => { out += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  return Buffer.from(out + "trailer\n<< /Root 1 0 R >>\n%%EOF", "latin1");
}

test("the PDF reader returns upright positions and splits a TJ at a big jump", () => {
  // Rotate 90: text drawn along the page's y axis reads left to right. Drawing at user (100, 50) lands at upright x=50, y=100.
  const pdf = tinyPdf("BT /F1 8 Tf 0 1 -1 0 100 50 Tm [(12.00)-12000(34.50)]TJ ET");
  const [page] = extractPdfText(pdf);
  assert.equal(page.width, 842); assert.equal(page.height, 595);
  assert.deepEqual(page.runs.map(run => run.text), ["12.00", "34.50"]);
  assert.equal(Math.round(page.runs[0].x), 50); assert.equal(Math.round(page.runs[0].y), 100);
  assert.ok(page.runs[1].x > page.runs[0].end + 50, "the second number sits a long way to the right");
  assert.throws(() => extractPdfText(Buffer.from("not a pdf")), /not a PDF/);
});

// One made-up box in the agency layout: serial, code, name, days, rate, earned wages, ESI, EPF, welfare fund, dues, deductions, net, "GRAND TOTAL".
function box(top, serial, name, code, nums) {
  const run = (x, y, text, size = 8) => ({ text, x, y: top + y, size, end: x + textWidth(text, size) });
  const right = (end, y, text) => run(end - textWidth(text, 8), y, text);
  return [
    run(30, 16, `  ${serial}`), run(46, 0, "01/01/2025"), run(226, 0, `    ${code}`), run(46, 12, name, 7), run(46, 23, "FATHER NAME", 7),
    right(287, 12, nums.basic), right(375, 48, nums.monthly), right(401, 17, nums.days), right(458, 5, nums.wages),
    ...(nums.esi ? [right(598, 5, nums.esi), right(598, 18, nums.epf)] : []),
    right(676, 32, "5.00"), right(735, 5, nums.dues), right(735, 18, nums.ded), right(735, 45, nums.net),
    { text: "GRAND TOTAL", x: 250, y: top + 50, size: 6, end: 285 },
  ];
}
const page = runs => [{ width: 842, height: 595, runs: runs.flatMap(run => Array.isArray(run) ? run : [run]) }];

test("a box of the agency layout is read into one person, and the register total is checked", () => {
  const runs = [
    box(195, 1, "ASHA DEVI", "35", { basic: "20000.00", monthly: "20000.00", days: "30.0", wages: "20000.00", dues: "20000.00", ded: "5.00", net: "19995.00" }),
    box(259, 2, "BIKRAM SINGH", "36", { basic: "15000.00", monthly: "15000.00", days: "29.5", wages: "14750.00", esi: "111.00", epf: "1770.00", dues: "14750.00", ded: "1886.00", net: "12864.00" }),
    { text: "GRAND TOTAL :", x: 114, y: 330, size: 8, end: 160 },
    { text: "34750.00", x: 430, y: 335, size: 8, end: 460 }, { text: "34750.00", x: 700, y: 335, size: 8, end: 735 }, { text: "1891.00", x: 700, y: 348, size: 8, end: 735 }, { text: "32859.00", x: 700, y: 375, size: 8, end: 735 },
  ];
  const parsed = parseAgencySheet(page(runs), textWidth);
  assert.equal(parsed.rows.length, 2);
  const [asha, bikram] = parsed.rows;
  assert.equal(asha.code, "35"); assert.equal(asha.name, "ASHA DEVI"); assert.equal(asha.days, 30); assert.equal(asha.net, 19995); assert.equal(asha.lwf, 5);
  assert.equal(bikram.days, 29.5); assert.equal(bikram.esi, 111); assert.equal(bikram.epf, 1770); assert.equal(bikram.deductions, 1886); assert.equal(bikram.net, 12864);
  assert.deepEqual(checkAgencySheet(parsed), []);
  // a register total that does not match is reported in plain words
  const wrong = parseAgencySheet(page([...runs.slice(0, 2), { text: "GRAND TOTAL :", x: 114, y: 330, size: 8, end: 160 }, { text: "99999.00", x: 700, y: 335, size: 8, end: 735 }, { text: "1891.00", x: 700, y: 348, size: 8, end: 735 }, { text: "32859.00", x: 700, y: 375, size: 8, end: 735 }]), textWidth);
  assert.ok(checkAgencySheet(wrong).some(text => /total dues 99999/.test(text)));
});

test("people are matched by staff code (zeros ignored) then by name, and only real differences are listed", () => {
  const sheet = [
    { section: "salary", code: "35", name: "ASHA DEVI", days: 30, dues: 20000, epf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 19995 },
    { section: "salary", code: "36", name: "BIKRAM SINGH", days: 29.5, dues: 14750, epf: 1770, esi: 111, lwf: 5, advance: 0, deductions: 1886, net: 12864 },
    { section: "wages", code: "99", name: "CHITRA ROY", days: 30, dues: 10000, epf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 9995 },
    { section: "wages", code: "63", name: "SHIV SHARMA", days: 27, dues: 23400, epf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 23395 },
  ];
  const app = [
    { code: "035", name: "Asha Devi", days: 30, gross: 20000, pf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 19995 },
    { code: "36", name: "Bikram Singh", days: 28.5, gross: 14250, pf: 1710, esi: 107, lwf: 5, advance: 0, deductions: 1822, net: 12428 },
    { code: "X-7", name: "Chitra Roy", days: 30, gross: 10000, pf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 9995 },
    { code: "88", name: "Dev Kumar", days: 30, gross: 12000, pf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 11995 },
  ];
  const r = compareAgency(sheet, app);
  assert.deepEqual(r.people.map(p => `${p.name}:${p.status}`), ["ASHA DEVI:same", "BIKRAM SINGH:different", "CHITRA ROY:same", "SHIV SHARMA:only_sheet", "Dev Kumar:only_app"]);
  const bikram = r.people[1];
  assert.deepEqual(bikram.diffs.map(d => d.field), ["days", "dues", "epf", "esi", "deductions", "net"]);
  assert.equal(bikram.diffs[0].diff, -1); assert.equal(bikram.diffs.at(-1).diff, -436);
  assert.equal(r.summary.same, 2); assert.equal(r.summary.different, 1); assert.equal(r.summary.onlySheet, 1); assert.equal(r.summary.onlyApp, 1);
  // sub-rupee rounding is not a difference
  assert.equal(compareAgency([sheet[0]], [{ ...app[0], gross: 20000.4 }]).people[0].status, "same");
});

test("a chosen link beats matching, and 'leave out' is not a blocker", () => {
  const sheet = [{ section: "salary", code: "63", name: "SHIV SHARMA", days: 27, dues: 23400, epf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 23395 }, { section: "salary", code: "7", name: "NO ONE", days: 30, dues: 100, epf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 95 }];
  const app = [{ code: "VEL-110", name: "Shiv Kumar", days: 27, gross: 23400, pf: 0, esi: 0, lwf: 5, advance: 0, deductions: 5, net: 23395 }];
  const r = compareAgency(sheet, app, { "63": "VEL-110", "7": SKIP });
  assert.deepEqual(r.people.map(p => `${p.code}:${p.status}`), ["63:same", "7:skipped"]);
  assert.equal(r.summary.skipped, 1); assert.equal(r.summary.onlyApp, 0); assert.equal(r.summary.sheetNet, 23395);
});

test("adopting the sheet sets days, earnings and deductions head by head and keeps the app's own figures", () => {
  const result = {
    payable_days: 26, calendar_days: 30, gross_earnings: 26000, deductions: 1500, net_pay: 24500, employer_cost: 27000,
    calculation_trace: { grossEarnings: 26000, context: { MONTHLY_BASIC: 30000, ADVANCE_LEDGER_BALANCE: 0, PAYABLE_DAYS: 26 },
      lines: [{ code: "PAYABLE_DAYS", category: "calculation", amount: 26 }, { code: "EARNED_BASIC", category: "earning", amount: 26000 }, { code: "PF_EMPLOYEE", category: "deduction", amount: 1500 }, { code: "LWF_EMPLOYER", category: "employer_contribution", amount: 20 }], provenance: { x: 1 } },
  };
  const sheet = { section: "salary", serial: 6, code: "82", name: "T", days: 29.5, wages: 14750, earnedHra: 0, earnedCa: 0, earnedOa: 0, dues: 14750, esi: 111, epf: 1770, lwf: 5, advance: 0, deductions: 1886, net: 12864 };
  const out = adoptSheetRow(result, sheet, { appliedAt: "2026-12-10T00:00:00Z", file: "x.pdf" });
  assert.equal(out.payable_days, 29.5); assert.equal(out.absent_days, 0.5);
  assert.equal(out.gross_earnings, 14750); assert.equal(out.deductions, 1886); assert.equal(out.net_pay, 12864);
  const line = code => out.calculation_trace.lines.find(l => l.code === code)?.amount;
  assert.equal(line("EARNED_BASIC"), 14750); assert.equal(line("PF_EMPLOYEE"), 1770); assert.equal(line("ESI_EMPLOYEE"), 111); assert.equal(line("LWF_EMPLOYEE"), 5);
  assert.equal(line("PF_EMPLOYER_EPS"), Math.round(14750 * 0.0833)); assert.equal(line("ESI_EMPLOYER"), Math.round(14750 * 0.0325)); assert.equal(line("LWF_EMPLOYER"), 20);
  assert.equal(line("PAYABLE_DAYS"), 29.5);
  assert.equal(out.calculation_trace.context.PF_EMPLOYEE, 1770);
  assert.deepEqual(out.calculation_trace.provenance.agencySheet.before, { payableDays: 26, gross: 26000, deductions: 1500, net: 24500, employerCost: 27000 });
  // applying again keeps the first "before" and gives the same figures
  const twice = adoptSheetRow({ ...result, ...out }, sheet, { appliedAt: "later" });
  assert.equal(twice.net_pay, 12864); assert.equal(twice.calculation_trace.provenance.agencySheet.before.net, 24500);
  // anything the heads do not explain goes to an "other" line so the totals still equal the sheet
  const odd = adoptSheetRow(result, { ...sheet, wages: 10000, dues: 14750, deductions: 2000, net: 12750 });
  assert.equal(odd.gross_earnings, 14750); assert.equal(odd.deductions, 2000); assert.equal(odd.net_pay, 12750);
  assert.equal(odd.calculation_trace.lines.find(l => l.code === "AGENCY_OTHER_EARNINGS").amount, 4750);
  assert.equal(odd.calculation_trace.lines.find(l => l.code === "OTHER_DEDUCTIONS").amount, 114);
});
