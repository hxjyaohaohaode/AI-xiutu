import test from 'node:test';
import assert from 'node:assert/strict';
import {
  automationAt,
  clipLength,
  duration,
  gainAt,
  splitClip,
  trimTimeline,
  validClip,
  type Clip,
  type Timeline,
} from '../src/media/timeline-model';
const clip = (id: string, rate: number): Clip => ({
  id,
  assetId: id,
  name: id,
  duration: 12,
  inPoint: 2,
  outPoint: 8,
  rate,
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
  caption: id,
});
const timeline: Timeline = {
  id: 't',
  owner: 'o',
  version: 1,
  title: 't',
  format: 'wide',
  clips: [clip('a', 1), clip('b', 2), clip('c', 0.5)],
};
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8);
test('rolling, sliding, slipping and ripple trims use authored rate per side and do not partially change at limits', () => {
  const roll = trimTimeline(timeline, 0, 'roll', 1)!;
  near(roll.clips[0]!.outPoint, 8 + 1 / 30);
  near(roll.clips[1]!.inPoint, 2 + 2 / 30);
  near(duration(roll), duration(timeline));
  const slip = trimTimeline(timeline, 1, 'slip', -2)!;
  near(slip.clips[1]!.outPoint, 8 - 4 / 30);
  near(clipLength(slip.clips[1]!), 3);
  const slide = trimTimeline(timeline, 1, 'slide', 3)!;
  near(slide.clips[0]!.outPoint, 8 + 0.1);
  near(slide.clips[2]!.inPoint, 2 + 0.05);
  near(duration(slide), duration(timeline));
  assert.deepEqual(slide.clips[1], timeline.clips[1]);
  near(duration(trimTimeline(timeline, 1, 'ripple-in', 3)!), duration(timeline) - 0.1);
  near(duration(trimTimeline(timeline, 1, 'ripple-out', 3)!), duration(timeline) + 0.1);
  for (const [index, op, frames] of [
    [2, 'roll', 1],
    [0, 'slide', 2],
    [1, 'slip', 200],
    [0, 'roll', 300],
  ] as const)
    assert.equal(trimTimeline(timeline, index, op, frames), null);
  assert.equal(timeline.clips[0]!.outPoint, 8);
});
test('source-clock automation survives split and slip while fades use delivery seconds', () => {
  const c: Clip = {
    ...clip('b', 2),
    fadeIn: 1,
    fadeCurve: 'equalPower',
    volumeKeys: [
      { time: 2, gain: 0.2 },
      { time: 4, gain: 0.6 },
      { time: 8, gain: 1 },
    ],
  };
  near(automationAt(c, 3), 0.4);
  near(gainAt(c, 3), 0.4 * Math.SQRT1_2);
  near(gainAt({ ...c, fadeCurve: 'linear' }, 3), 0.2);
  near(gainAt({ ...c, fadeCurve: 'smooth' }, 2.5), 0.3 * 0.15625);
  const pair = splitClip(c, 5)!;
  near(gainAt(pair[0]!, 4), gainAt(c, 4));
  near(gainAt(pair[1]!, 6), gainAt(c, 6));
  near(gainAt(pair[0]!, 5), gainAt(pair[1]!, 5));
  assert.equal(validClip({ ...c, volumeKeys: [{ time: 12.1, gain: 1 }] }), false);
  assert.equal(
    validClip({
      ...c,
      volumeKeys: [
        { time: 3, gain: 1 },
        { time: 2, gain: 0 },
      ],
    }),
    false,
  );
  assert.equal(validClip({ ...c, volumeKeys: [{ time: 2, gain: Infinity }] }), false);
});
