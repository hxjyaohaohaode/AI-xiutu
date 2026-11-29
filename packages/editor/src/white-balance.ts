import { linearToSrgb, srgbToLinear } from './transfer.js';
import type { RGBAImage } from './types.js';

// Coefficients are in exposure stops at the endpoints of the signed sliders.
export const balanceStops = { temperature: 0.35, tintRedBlue: 0.12, tintGreen: -0.18 } as const;

export function sampleWhiteBalance(image: RGBAImage, x: number, y: number) {
  if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) || !image.width || !image.height)
    return null;
  const px = Math.round(x * (image.width - 1)),
    py = Math.round(y * (image.height - 1));
  const samples: number[][] = [[], [], []];
  for (let row = Math.max(0, py - 2); row <= Math.min(py + 2, image.height - 1); row++)
    for (let col = Math.max(0, px - 2); col <= Math.min(px + 2, image.width - 1); col++) {
      const offset = (row * image.width + col) * 4;
      const rgb = [image.data[offset]!, image.data[offset + 1]!, image.data[offset + 2]!];
      if (image.data[offset + 3]! < 224 || rgb.some((n) => n <= 8 || n >= 247)) continue;
      rgb.forEach((n, i) => samples[i]!.push(srgbToLinear(n / 255)));
    }
  if (!samples[0]!.length) return null;
  const linear = samples.map((values) => {
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
  });
  const [r, g, b] = linear as [number, number, number];
  const temp = (Math.log2(b / r) * 100) / (2 * balanceStops.temperature);
  const tint =
    (Math.log2(g / Math.sqrt(r * b)) * 100) / (balanceStops.tintRedBlue - balanceStops.tintGreen);
  const signed = (v: number) => Math.min(100, Math.max(-100, Math.round(v)));
  return {
    temperature: signed(temp),
    tint: signed(tint),
    rgb: linear.map((n) => Math.round(linearToSrgb(n) * 255)) as [number, number, number],
    limited: Math.abs(temp) > 100 || Math.abs(tint) > 100,
  };
}

/** Channel clipping in the rendered eight-bit sRGB raster, excluding fully transparent pixels. */
export function channelClipping(image: RGBAImage) {
  const overlay = new Uint8ClampedArray(image.data.length);
  let shadow = 0,
    highlight = 0,
    both = 0,
    visible = 0;
  for (let i = 0; i < overlay.length; i += 4) {
    const alpha = image.data[i + 3]!;
    if (!alpha) continue;
    visible++;
    const r = image.data[i]!,
      g = image.data[i + 1]!,
      b = image.data[i + 2]!;
    const low = Math.min(r, g, b) === 0,
      high = Math.max(r, g, b) === 255;
    if (!low && !high) continue;
    if (low) shadow++;
    if (high) highlight++;
    if (low && high) both++;
    overlay[i] = high ? 255 : 38;
    overlay[i + 1] = low && high ? 25 : high ? 49 : 112;
    overlay[i + 2] = low ? 255 : 26;
    overlay[i + 3] = Math.round(alpha * 0.82);
  }
  return { overlay, shadow, highlight, both, visible };
}
