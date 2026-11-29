import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateSheet } from '../src/office-data/formulas.js';
function compute(formula: string, entries: string[] = []) {
  return calculateSheet({
    kind: 'table',
    line: 0,
    headers: ['Values', 'Result'],
    rows: (entries.length ? entries : ['']).map((x) => [x, '']),
    formulas: { B2: formula },
  }).get('B2')!.value;
}
function near(value: unknown, expected: number, tolerance = 1e-8) {
  assert.equal(typeof value, 'number', JSON.stringify(value));
  assert.ok(Math.abs(Number(value) - expected) < tolerance, JSON.stringify({ value, expected }));
}
test('catalog M13-022/024/048 · 1900-system serials, local-time independence, month boundaries, formatting and holiday ranges', () => {
  assert.equal(compute('=DATE(2008,1,2)'), 39449);
  assert.equal(compute('=MONTH(DATE(2024,14,0))'), 1);
  assert.equal(compute('=DAY(DATE(1900,2,29))'), 29);
  assert.equal(compute('=YEAR(DATE(2024,12,32))'), 2025);
  assert.equal(compute('=TEXT(25,"00000")'), '00025');
  assert.equal(compute('=TEXT(EOMONTH(DATE(2024,1,1),1),"yyyy-mm-dd")'), '2024-02-29');
  assert.equal(compute('=DAY(EDATE(DATE(2024,1,31),1))'), 29);
  assert.equal(compute('=NETWORKDAYS(DATE(2024,1,5),DATE(2024,1,9),A2:A3)', ['45299', '45299']), 2);
  assert.equal(
    compute('=TEXT(WORKDAY(DATE(2024,1,5),1,A2:A3),"yyyy-mm-dd")', ['45299', '45299']),
    '2024-01-09',
  );
  assert.equal(
    compute('=TEXT(WORKDAY(DATE(2024,1,9),-1,A2:A3),"yyyy-mm-dd")', ['45299', '45299']),
    '2024-01-05',
  );
  assert.deepEqual(compute('=DATE(10000,1,1)'), { error: '#NUM!' });
});
test('catalog M13-049 · periodic IRR, end-of-period NPV, annuity timing, zero rates and absent roots', () => {
  const flows = ['-70000', '12000', '15000', '18000', '21000', '26000'];
  near(compute('=IRR(A2:A7)', flows), 0.086630948, 1e-6);
  near(compute('=NPV(0.1,A3:A7)+A2', flows), -2683.3114976001543, 1e-7);
  near(compute('=PMT(0.08/12,10,10000)'), -1037.03, 0.01);
  near(compute('=PMT(0,10,10000)'), -1000);
  near(compute('=PV(0,10,-1000)'), 10000);
  near(compute('=FV(0,10,-1000)'), 10000);
  assert.deepEqual(compute('=IRR(A2:A3)', ['2', '3']), { error: '#NUM!' });
});
test('catalog M13-050 · sample and population statistics, normal and Student confidence intervals', () => {
  const data = ['2', '4', '4', '4', '5', '5', '7', '9'];
  near(compute('=STDEV.P(A2:A9)', data), 2);
  near(compute('=VAR.S(A2:A9)', data), 32 / 7);
  near(compute('=CONFIDENCE.NORM(0.05,2.5,50)'), 0.692951912, 0.000001);
  near(compute('=CONFIDENCE.T(0.05,1,50)'), 0.2841968555, 0.000001);
  assert.deepEqual(compute('=CONFIDENCE.T(0.05,1,1)'), { error: '#DIV/0!' });
});
