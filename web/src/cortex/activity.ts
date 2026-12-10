import type { CognitiveEvent, RegionId } from "../../../shared/cognition";
import { REGIONS } from "../../../shared/cognition";

/**
 * Renderer-side activation state, driven ONLY by real backend events.
 * activation decays exponentially; nothing here is generated without an event.
 */
export const activation = new Float32Array(REGIONS.length);
export const failure = new Float32Array(REGIONS.length);
export const nodeFlash = new Map<string, { t: number; fail: boolean }>();

export interface Pulse {
  from: RegionId;
  to: RegionId;
  t0: number;
  fail: boolean;
}
export const pulses: Pulse[] = [];

const FAIL = /(failed|denied|contradiction|emergency_stop|cancelled)$/;

export function applyEvent(e: CognitiveEvent, nowMs: number) {
  const i = REGIONS.indexOf(e.region);
  const fail = FAIL.test(e.type);
  activation[i] = Math.min(2.2, activation[i] + (e.type === "runtime.status" ? 0.15 : 0.9));
  if (fail) failure[i] = Math.min(1.5, failure[i] + 1);
  if (e.from && e.from !== e.region) {
    activation[REGIONS.indexOf(e.from)] = Math.min(2.2, activation[REGIONS.indexOf(e.from)] + 0.35);
    pulses.push({ from: e.from, to: e.region, t0: nowMs, fail });
    if (pulses.length > 64) pulses.shift();
  }
  for (const id of e.nodeIds) nodeFlash.set(id, { t: nowMs, fail });
}

export function decay(dt: number) {
  const k = Math.exp(-dt * 0.9);
  const kf = Math.exp(-dt * 0.6);
  for (let i = 0; i < activation.length; i++) {
    activation[i] *= k;
    failure[i] *= kf;
  }
}
