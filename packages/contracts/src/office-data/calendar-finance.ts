import SSF from 'ssf';
import type { CellValue } from './formulas.js';

export const calendarFinanceFunctions = [
  'DATE',
  'YEAR',
  'MONTH',
  'DAY',
  'EOMONTH',
  'EDATE',
  'DAYS',
  'WORKDAY',
  'NETWORKDAYS',
  'TEXT',
  'NPV',
  'PMT',
  'PV',
  'FV',
  'IRR',
  'STDEV.S',
  'STDEV.P',
  'VAR.S',
  'VAR.P',
  'CONFIDENCE.NORM',
  'CONFIDENCE.T',
] as const;
const names = new Set<string>(calendarFinanceFunctions);
const valueError = { error: '#VALUE!' } as const,
  numError = { error: '#NUM!' } as const,
  divError = { error: '#DIV/0!' } as const;
const dayMs = 86_400_000,
  epoch = Date.UTC(1899, 11, 31),
  maxDay = 2_958_465;
type Arg = CellValue | CellValue[];
const scalar = (v: Arg | undefined) => (Array.isArray(v) ? v[0] : v);
function numeric(v: Arg | undefined) {
  const n = scalar(v);
  if (typeof n === 'number') return n;
  if (n === null || typeof n === 'boolean') return Number(n);
  return typeof n === 'string' && n.trim() !== '' && Number.isFinite(Number(n)) ? Number(n) : NaN;
}
function serial(year: number, month: number, day: number) {
  const stamp = Date.UTC(year, month - 1, 1),
    base = (stamp - epoch) / dayMs;
  return base + (stamp >= Date.UTC(1900, 2, 1) ? 1 : 0) + day - 1;
}
function parts(n: number) {
  if (n === 60) return { year: 1900, month: 2, day: 29 };
  if (n === 0) return { year: 1900, month: 1, day: 0 };
  const d = new Date(epoch + (n - (n > 60 ? 1 : 0)) * dayMs);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
const validDate = (n: number) => Number.isFinite(n) && n >= 0 && n <= maxDay;
const result = (n: number) => (Number.isFinite(n) ? Number(n.toPrecision(15)) : numError);
const weekday = (n: number) => {
  const w = (n + 6) % 7;
  return w !== 0 && w !== 6;
};
function weekdays(start: number, end: number, holidays: Set<number>) {
  const n = end - start + 1;
  if (n <= 0) return 0;
  const whole = Math.floor(n / 7);
  let count = whole * 5;
  for (let d = start + whole * 7; d <= end; d++) if (weekday(d)) count++;
  for (const h of holidays) if (h >= start && h <= end && weekday(h)) count--;
  return count;
}
function workday(start: number, steps: number, holidays: Set<number>, spend: () => void) {
  if (!steps) return start;
  let lo = steps > 0 ? start + 1 : 0,
    hi = steps > 0 ? maxDay : start - 1;
  const target = Math.abs(steps),
    count = (d: number) =>
      steps > 0 ? weekdays(start + 1, d, holidays) : weekdays(d, start - 1, holidays);
  if (lo > hi || count(steps > 0 ? hi : lo) < target) return numError;
  while (lo < hi) {
    spend();
    const mid = steps > 0 ? Math.floor((lo + hi) / 2) : Math.ceil((lo + hi) / 2);
    if (steps > 0) {
      if (count(mid) >= target) hi = mid;
      else lo = mid + 1;
    } else if (count(mid) >= target) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
function interest(name: string, args: Arg[], spend: () => void) {
  const a = numeric(args[0]);
  if (name === 'NPV') {
    if (args.length < 2 || !Number.isFinite(a)) return valueError;
    if (a === -1) return divError;
    const flows = args
      .slice(1)
      .flat()
      .filter((x): x is number => typeof x === 'number');
    let total = 0;
    for (let i = flows.length - 1; i >= 0; i--) {
      spend();
      total = (total + flows[i]!) / (1 + a);
    }
    return result(total);
  }
  if (name === 'IRR') {
    const flows = [args[0] ?? []].flat().filter((x): x is number => typeof x === 'number');
    if (args.length < 1 || args.length > 2) return valueError;
    if (!flows.some((x) => x > 0) || !flows.some((x) => x < 0)) return numError;
    let rate = args[1] === undefined ? 0.1 : numeric(args[1]);
    if (!Number.isFinite(rate) || rate <= -1) return numError;
    const scale = Math.max(...flows.map(Math.abs));
    const cash = flows.map((x) => x / scale);
    for (let pass = 0; pass < 40; pass++) {
      const z = 1 / (1 + rate);
      let sum = 0,
        derivative = 0;
      for (let i = cash.length - 1; i >= 0; i--) {
        spend();
        derivative = derivative * z + sum;
        sum = sum * z + cash[i]!;
      }
      if (Math.abs(sum) < 1e-12) return result(rate);
      const slope = -derivative * z * z;
      if (!Number.isFinite(slope) || slope === 0) return numError;
      const next = rate - sum / slope;
      rate = next <= -1 ? (rate - 1) / 2 : next;
      if (!Number.isFinite(rate)) return numError;
    }
    return numError;
  }
  if (args.length < 3 || args.length > 5) return valueError;
  const periods = numeric(args[1]),
    payment = numeric(args[2]),
    balance = args[3] === undefined ? 0 : numeric(args[3]),
    type = args[4] === undefined ? 0 : numeric(args[4]);
  if (![a, periods, payment, balance, type].every(Number.isFinite)) return valueError;
  if (type !== 0 && type !== 1) return numError;
  const growth = Math.pow(1 + a, periods),
    factor = a === 0 ? periods : (a > -1 ? Math.expm1(periods * Math.log1p(a)) : growth - 1) / a;
  if (name === 'PMT')
    return factor === 0
      ? divError
      : result(-(payment * growth + balance) / (factor * (1 + a * type)));
  if (name === 'FV') return result(-(balance * growth + payment * factor * (1 + a * type)));
  return growth === 0 ? divError : result(-(balance + payment * factor * (1 + a * type)) / growth);
}
// Normal and Student confidence intervals share an inverse CDF. The t density is normalized
// using log-gamma and its tails via a continued fraction, avoiding subtraction near p=1.
function logGamma(z: number) {
  const coeff = [
    676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406,
    12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  let v = 0.9999999999998099;
  const x = z - 1;
  for (let i = 0; i < coeff.length; i++) v += coeff[i]! / (x + i + 1);
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(v);
}
function betaFraction(x: number, a: number, b: number) {
  if (x === 0 || x === 1) return x;
  const head = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x),
  );
  function fraction(x: number, a: number, b: number) {
    let c = 1,
      d = 1 - ((a + b) * x) / (a + 1);
    const safe = (v: number) => (Math.abs(v) < 1e-300 ? 1e-300 : v);
    d = 1 / safe(d);
    let h = d;
    for (let m = 1; m <= 140; m++) {
      const j = 2 * m;
      for (const n of [
        (m * (b - m) * x) / ((a + j - 1) * (a + j)),
        (-(a + m) * (a + b + m) * x) / ((a + j) * (a + j + 1)),
      ]) {
        d = 1 / safe(1 + n * d);
        c = safe(1 + n / c);
        const delta = d * c;
        h *= delta;
        if (n < 0 && Math.abs(delta - 1) < 2e-14) return h;
      }
    }
    return h;
  }
  return x < (a + 1) / (a + b + 2)
    ? (head * fraction(x, a, b)) / a
    : 1 - (head * fraction(1 - x, b, a)) / b;
}
function normalTail(z: number) {
  // Abramowitz and Stegun 26.2.17. Maximum absolute error is below 8e-8.
  const t = 1 / (1 + 0.2316419 * z);
  return (
    (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  );
}
function statistics(name: string, args: Arg[]) {
  if (name.startsWith('CONFIDENCE.')) {
    if (args.length !== 3) return valueError;
    const alpha = numeric(args[0]),
      s = numeric(args[1]),
      n = Math.trunc(numeric(args[2]));
    if (![alpha, s, n].every(Number.isFinite)) return valueError;
    if (alpha <= 0 || alpha >= 1 || s <= 0 || n < 1) return numError;
    if (name === 'CONFIDENCE.T' && n === 1) return divError;
    const df = n - 1,
      tail = (x: number) =>
        name === 'CONFIDENCE.NORM' || df > 100000
          ? normalTail(x)
          : 0.5 * betaFraction(df / (df + x * x), df / 2, 0.5);
    let lo = 0,
      hi = 1;
    while (tail(hi) > alpha / 2 && hi < 1e15) hi *= 2;
    if (tail(hi) > alpha / 2) return numError;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (tail(mid) > alpha / 2) lo = mid;
      else hi = mid;
    }
    return result((((lo + hi) / 2) * s) / Math.sqrt(n));
  }
  const nums = args.flat().filter((v): v is number => typeof v === 'number');
  const sample = name.endsWith('.S');
  if (nums.length < (sample ? 2 : 1)) return divError;
  let n = 0,
    mean = 0,
    m2 = 0;
  for (const x of nums) {
    n++;
    const delta = x - mean;
    mean += delta / n;
    m2 += delta * (x - mean);
  }
  const v = m2 / (sample ? n - 1 : n);
  return result(name.startsWith('STDEV') ? Math.sqrt(v) : v);
}
export function calendarFinance(
  name: string,
  args: Arg[],
  spend: () => void,
): CellValue | undefined {
  if (!names.has(name)) return undefined;
  if (['NPV', 'IRR', 'PMT', 'PV', 'FV'].includes(name)) return interest(name, args, spend);
  if (name.includes('.')) return statistics(name, args);
  const a = numeric(args[0]),
    b = numeric(args[1]),
    first = Math.trunc(a),
    second = Math.trunc(b);
  if (name === 'TEXT') {
    const format = scalar(args[1]);
    if (args.length !== 2 || typeof format !== 'string' || format.length > 200) return valueError;
    const input = scalar(args[0]);
    if (typeof input === 'object' && input !== null) return valueError;
    try {
      return SSF.format(format, input ?? 0);
    } catch {
      return valueError;
    }
  }
  if (args.length < 1 || !Number.isFinite(a)) return valueError;
  if (name === 'DATE') {
    const day = Math.trunc(numeric(args[2]));
    if (args.length !== 3 || !Number.isFinite(b) || !Number.isFinite(day)) return valueError;
    if (first < 0 || first > 9999) return numError;
    const d = serial(first < 1900 ? first + 1900 : first, second, day);
    return validDate(d) ? d : numError;
  }
  if (!validDate(first)) return numError;
  const p = parts(first);
  if (name === 'YEAR' || name === 'MONTH' || name === 'DAY') {
    if (args.length !== 1) return valueError;
    return name === 'YEAR' ? p.year : name === 'MONTH' ? p.month : p.day;
  }
  if (!Number.isFinite(b)) return valueError;
  if (name === 'DAYS') return args.length === 2 && validDate(second) ? first - second : valueError;
  if (name === 'EOMONTH' || name === 'EDATE') {
    if (args.length !== 2) return valueError;
    const end = serial(p.year, p.month + second + 1, 1) - 1;
    const d = name === 'EOMONTH' ? end : Math.min(end, serial(p.year, p.month + second, p.day));
    return validDate(d) ? d : numError;
  }
  if (args.length < 2 || args.length > 3) return valueError;
  const days = [args[2] ?? []].flat().filter((v) => v !== null),
    holidays = new Set<number>();
  for (const item of days) {
    const day = Math.trunc(numeric(item));
    if (!validDate(day)) return valueError;
    holidays.add(day);
  }
  if (name === 'NETWORKDAYS') {
    if (!validDate(second)) return numError;
    return first <= second ? weekdays(first, second, holidays) : -weekdays(second, first, holidays);
  }
  return workday(first, second, holidays, spend);
}
