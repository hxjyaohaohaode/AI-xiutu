import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { calculateSheet } from '@ai-xiutu/contracts/office-data';

if (process.platform !== 'win32') throw Error('Requires desktop Microsoft Excel on Windows');
const out = resolve(process.env.OFFICE_QA_OUTPUT ?? 'artifacts/catalog-verification');
await mkdir(out, { recursive: true });
const examples = [
  ['SUM', '=SUM(A2:A7)'],
  ['AVERAGE', '=AVERAGE(A2:A7)'],
  ['COUNT', '=COUNT(A2:A7)'],
  ['COUNTA', '=COUNTA(A2:A7)'],
  ['MIN', '=MIN(A2:A7)'],
  ['MAX', '=MAX(A2:A7)'],
  ['IF', '=IF(A2<0,"debit","credit")'],
  ['IFS', '=IFS(A2>0,"credit",A2<0,"debit",TRUE,"zero")'],
  ['AND', '=IF(AND(A2<0,A3>0),1,0)'],
  ['OR', '=IF(OR(A2>0,A3<0),1,0)'],
  ['COUNTIFS', '=COUNTIFS(A2:A7,">=15000",A2:A7,"<26000")'],
  ['SUMIFS', '=SUMIFS(A2:A7,A2:A7,">=15000",A2:A7,"<26000")'],
  ['XLOOKUP', '=XLOOKUP(18000,A2:A7,A3:A8)'],
  ['XLOOKUP no match', '=XLOOKUP(1,A2:A7,A3:A8,"none")'],
  ['VLOOKUP', '=VLOOKUP(18000,A2:A7,1,FALSE)'],
  ['INDEX', '=INDEX(A2:A7,3)'],
  ['MATCH', '=MATCH(18000,A2:A7,0)'],
  ['LEFT', '=LEFT("STUDIO",3)'],
  ['MID', '=MID("STUDIO",2,3)'],
  ['RIGHT', '=RIGHT("STUDIO",3)'],
  ['ROUND', '=ROUND(-12.75,1)'],
  ['ROUNDUP', '=ROUNDUP(-12.73,1)'],
  ['IFERROR', '=IFERROR(1/0,"empty")'],
  ['SUM blank and text', '=SUM(A7:A11)'],
  ['AVERAGE blank and text', '=AVERAGE(A7:A11)'],
  ['SUM error', '=IFERROR(SUM(A2:A3,1/0),"range error")'],
  ['AVERAGE error', '=IFERROR(AVERAGE(A2:A3,1/0),"range error")'],
  ['COUNT mixed', '=COUNT(A7:A11)'],
  ['COUNTA mixed', '=COUNTA(A7:A11)'],
  ['IF numeric', '=IF(A2<0,7,"credit")'],
  ['IFS numeric', '=IFS(A2<0,7,TRUE,"credit")'],
  ['SUMIFS unequal', '=IFERROR(SUMIFS(A2:A7,A2:A3,">0"),"unequal")'],
  ['XLOOKUP reverse', '=XLOOKUP(45299,A2:A9,A1:A8,"none",0,-1)'],
  ['XLOOKUP forward', '=XLOOKUP(45299,A2:A9,A1:A8,"none",0,1)'],
  ['VLOOKUP approximate', '=VLOOKUP(16000,A3:A7,1,TRUE)'],
  ['VLOOKUP default', '=VLOOKUP(16000,A3:A7,1)'],
  ['VLOOKUP below minimum', '=IFNA(VLOOKUP(1,A3:A7,1,TRUE),"no tier")'],
  ['VLOOKUP wildcard', '=VLOOKUP("stu*",A11:A11,1,FALSE)'],
  ['MATCH ascending', '=MATCH(16000,A3:A7)'],
  ['MATCH descending', '=MATCH(16000,A12:A16,-1)'],
  ['MATCH wildcard', '=MATCH("stu?io",A11:A11,0)'],
  ['DATE', '=DATE(2008,1,2)'],
  ['YEAR', '=YEAR(DATE(2024,12,32))'],
  ['MONTH', '=MONTH(DATE(2024,14,0))'],
  ['DAY', '=DAY(DATE(1900,2,29))'],
  ['TEXT', '=TEXT(25,"00000")'],
  ['TEXT date', '=TEXT(EOMONTH(DATE(2024,1,1),1),"yyyy-mm-dd")'],
  ['EDATE', '=DAY(EDATE(DATE(2024,1,31),1))'],
  ['DAYS', '=DAYS(DATE(2024,3,1),DATE(2024,2,28))'],
  ['NETWORKDAYS', '=NETWORKDAYS(DATE(2024,1,5),DATE(2024,1,9),A8:A9)'],
  ['WORKDAY', '=WORKDAY(DATE(2024,1,5),1,A8:A9)'],
  ['WORKDAY backwards', '=WORKDAY(DATE(2024,1,9),-1,A8:A9)'],
  ['IRR', '=IRR(A2:A7)'],
  ['NPV', '=NPV(0.1,A3:A7)+A2'],
  ['PMT monthly', '=PMT(0.08/12,10,10000)'],
  ['PMT due', '=PMT(0.08/12,10,10000,0,1)'],
  ['PV', '=PV(0.04,5,-100)'],
  ['FV', '=FV(0.04,5,-100)'],
  ['STDEV.S', '=STDEV.S(A2:A7)'],
  ['STDEV.P', '=STDEV.P(A2:A7)'],
  ['VAR.S', '=VAR.S(A2:A7)'],
  ['VAR.P', '=VAR.P(A2:A7)'],
  ['CONFIDENCE.NORM', '=CONFIDENCE.NORM(0.05,2.5,50)'],
  ['CONFIDENCE.T', '=CONFIDENCE.T(0.05,1,50)'],
];
const values = [
  -70000,
  12000,
  15000,
  18000,
  21000,
  26000,
  45299,
  45299,
  null,
  'studio',
  26000,
  21000,
  18000,
  15000,
  12000,
];
const cases = examples.map(([name, formula]) => ({
  name,
  formula,
  value: calculateSheet({
    kind: 'table',
    line: 0,
    headers: ['Cash', 'Result'],
    rows: values.map((v) => [v === null ? '' : String(v), '']),
    formulas: { B2: formula },
  }).get('B2')?.value,
}));
const input = resolve(out, 'excel-input.json'),
  evidence = resolve(out, 'excel-native.json'),
  workbook = resolve(out, 'Excel公式实测.xlsx');
await writeFile(input, JSON.stringify({ cases, values }), 'utf8');
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-File',
    resolve('scripts/qa/excel-catalog.ps1'),
    input,
    workbook,
    evidence,
  ],
  { stdio: 'pipe', timeout: 120000, windowsHide: true },
);
const result = JSON.parse((await readFile(evidence, 'utf8')).replace(/^\uFEFF/, ''));
assert.equal(result.cases.length, cases.length);
for (const [index, r] of result.cases.entries()) {
  const c = cases[index];
  assert.equal(r.formula, c.formula);
  if (typeof c.value === 'number')
    assert.ok(
      Math.abs(r.value - c.value) < Math.max(1e-6, Math.abs(c.value) * 1e-9),
      JSON.stringify({ name: c.name, excel: r.value, app: c.value }),
    );
  else assert.equal(r.value, c.value, c.name);
}
console.log(result.version + ' · ' + cases.length + ' formulas match desktop Excel');
