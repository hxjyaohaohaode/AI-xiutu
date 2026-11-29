export interface MicrophoneFrame {
  pcm: ArrayBuffer;
  capturedAt: number;
}

const frameBytes = 960;
const frameMilliseconds = 20;
const maximumFrameAgeSeconds = 0.25;
const burstFrames = 10;

export function createMicrophoneFrameGate() {
  let remaining = burstFrames;
  let checkedAt: number | undefined;

  return (frame: MicrophoneFrame, audioTime: number, now = performance.now()): boolean => {
    if (
      frame.pcm.byteLength !== frameBytes ||
      !Number.isFinite(frame.capturedAt) ||
      Math.abs(audioTime - frame.capturedAt) > maximumFrameAgeSeconds
    ) return false;

    // The worklet keeps recording while the UI thread is busy. Drop old audio
    // and bound any burst of messages that arrives when the UI catches up.
    const elapsed = now - (checkedAt ?? now);
    remaining = Math.min(burstFrames, remaining + Math.max(0, elapsed) / frameMilliseconds);
    checkedAt = now;
    if (remaining < 1) return false;
    remaining -= 1;
    return true;
  };
}
