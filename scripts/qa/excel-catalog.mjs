import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { calculateSheet } from '@ai-xiutu/contracts/office-data';

if (process.platform !== 'win32') throw Error('Requires desktop Microsoft Excel on Windows');
const out = resolve(process.env.OFFICE_QA_OUTPUT ?? 'artifacts/catalog-verification');
await mkdir(out, { recursive: true });
const examples = [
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
const values = [-70000, 12000, 15000, 18000, 21000, 26000, 45299, 45299];
const cases = examples.map(([name, formula]) => ({
  name,
  formula,
  value: calculateSheet({
    kind: 'table',
    line: 0,
    headers: ['Cash', 'Result'],
    rows: values.map((v) => [String(v), '']),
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
