import { srgbToLinear, linearToSrgb } from './transfer.js';
import { balanceStops } from './white-balance.js';
import type { RGBAImage } from './types.js';

type RGB = [number, number, number];
export type ColorMatch = {
  version: 1;
  exposure: number;
  temperature: number;
  tint: number;
  protect?: RGB;
};
const linear = Float64Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));

/** Per-channel trimmed log averages. Ignore transparent areas and clipped colours that
 * cannot describe channel gain. Weight remaining observations by their visible coverage. */
export function colorSignature(image: RGBAImage): RGB | null {
  const channels = [new Float64Array(256), new Float64Array(256), new Float64Array(256)];
  let weight = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const r = image.data[i]!,
      g = image.data[i + 1]!,
      b = image.data[i + 2]!,
      a = image.data[i + 3]! / 255;
    if (!a || Math.min(r, g, b) < 5 || Math.max(r, g, b) > 250) continue;
    weight += a;
    for (let c = 0; c < 3; c++) channels[c]![image.data[i + c]!]! += a;
  }
  if (!weight) return null;
  return channels.map((hist) => {
    const lo = weight * 0.1,
      hi = weight * 0.9;
    let seen = 0,
      sum = 0;
    for (let i = 1; i < hist.length; i++) {
      const next = seen + hist[i]!;
      const kept = Math.max(0, Math.min(next, hi) - Math.max(seen, lo));
      if (kept) sum += kept * Math.log2(linear[i]!);
      seen = next;
    }
    return sum / (hi - lo);
  }) as RGB;
}
const limit = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
export function matchColor(reference: RGB, target: RGB, strength: number): ColorMatch {
  const [r, g, b] = reference.map((n, i) => (n - target[i]!) * limit(strength, 0, 1)) as RGB;
  const tint = ((r + b) / 2 - g) / (balanceStops.tintRedBlue - balanceStops.tintGreen);
  const temperature = (r - b) / (2 * balanceStops.temperature);
  return {
    version: 1,
    exposure: limit(Math.round((g - balanceStops.tintGreen * tint) * 100) / 100, -5, 5),
    temperature: limit(Math.round(temperature * 100), -100, 100),
    tint: limit(Math.round(tint * 100), -100, 100),
  };
}

/** Apply the stored linear-light gains to the composited placement. Near the protected
 * source RGB, keep the pre-match pixels; feather the transition across the next 36 levels. */
export function applyColorMatch(image: RGBAImage, grade: ColorMatch): RGBAImage {
  if (!grade.exposure && !grade.temperature && !grade.tint) return image;
  const t = grade.temperature / 100,
    h = grade.tint / 100;
  const gains = [
    2 ** (grade.exposure + balanceStops.temperature * t + balanceStops.tintRedBlue * h),
    2 ** (grade.exposure + balanceStops.tintGreen * h),
    2 ** (grade.exposure - balanceStops.temperature * t + balanceStops.tintRedBlue * h),
  ];
  const lookup = gains.map((g) =>
    Uint8ClampedArray.from(linear, (v) => 255 * linearToSrgb(Math.min(1, v * g))),
  );
  const data = new Uint8ClampedArray(image.data);
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    let apply = 1;
    if (grade.protect) {
      const distance = Math.max(
        Math.abs(grade.protect[0] - data[i]!),
        Math.abs(grade.protect[1] - data[i + 1]!),
        Math.abs(grade.protect[2] - data[i + 2]!),
      );
      const f = limit((distance - 12) / 36, 0, 1);
      apply = f * f * (3 - 2 * f);
    }
    for (let c = 0; c < 3; c++) {
      const v = data[i + c]!;
      data[i + c] = v + apply * (lookup[c]![v]! - v);
    }
  }
  return { width: image.width, height: image.height, data };
}
