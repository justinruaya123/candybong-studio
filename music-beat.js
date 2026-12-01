"use strict";

const beatLimits = {minBpm:60, maxBpm:160, history:8, tolerance:0.17, minimumGap:350};
const minuteMs = 60000;
const sensitivityWindowMs = 4000;
const stockBrightnessSteps = 10;
const stockChannelStep = 10;
const maxChannelSteps = Math.floor(255 / stockChannelStep);
function musicMeter(value, gain) {
  return Math.min(1, value * gain / 100);
}
function musicTransition(previous, target, elapsed, duration) {
  // At the selected duration, a steady target has covered 99% of the distance.
  return duration === 0 ? target : target + (previous - target) * Math.pow(0.01, elapsed / duration);
}
function musicSolid(rgb, level) {
  const brightness = Math.ceil(level * stockBrightnessSteps);
  if (!brightness) return [0, 0, 0, 0];
  // v1.3 emits floor(channel / 10) * brightness. Trim RGB within each dimmer step.
  const channels = rgb.map(v => stockChannelStep * Math.min(maxChannelSteps,
    Math.round(v * level / brightness)));
  return [...channels, channels.some(v => v > 0) ? brightness : 0];
}
function musicSensitivity(value, center, percent) {
  return Math.min(1, Math.max(0, value + (percent / 100 - 1) * (value - center)));
}
function musicBrightness(energy, signalLevel, pulse, settings, center = 0.5) {
  const audible = Math.min(1, signalLevel / 0.09);
  const response = settings.loudness / 100;
  const wash = 0.45 * (1 - response) + musicSensitivity(energy, center, settings.brightnessSensitivity) * response;
  return settings.ceiling / 100 * audible * (wash + (1 - wash) * pulse * settings.strength / 100);
}
function medianBeat(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

class MusicBeatClock {
  constructor() {
    this.reset();
  }
  reset() {
    this.intervals = [];
    this.lastHit = this.lastPulse = this.matched = -Infinity;
    this.anchor = null;
    this.period = null;
    this.index = -1;
    this.cueIndex = -Infinity;
    this.rawDue = null;
  }
  setManual(now, bpm) {
    this.reset();
    this.anchor = now;
    this.index = 0;
    this.period = minuteMs / bpm;
  }
  expire(now) {
    if (!this.period || now - this.matched <= this.period * 3.25) return;
    if (now - this.lastHit > this.period * 3.25) this.reset();
    else {
      // New attacks may already be establishing a different tempo.
      this.period = null;
      this.cueIndex = -Infinity;
    }
  }
  observe(now, settings) {
    let dt = now - this.lastHit;
    if (dt < beatLimits.minimumGap) return;
    this.lastHit = now;
    if (this.period && dt > minuteMs / beatLimits.minBpm * 1.07 &&
        dt > 1.65 * this.period && dt < 2.35 * this.period) dt /= 2;
    // Allow a little timestamp jitter at the ends of the detector's useful range.
    if (dt >= minuteMs / beatLimits.maxBpm * 0.93 && dt <= minuteMs / beatLimits.minBpm * 1.07) {
      this.intervals.push(dt);
      if (this.intervals.length > beatLimits.history) this.intervals.shift();
    } else {
      this.intervals.length = 0;
    }
    const recent = this.intervals.slice(-3);
    let estimate = null;
    if (recent.length === 3) {
      const candidate = medianBeat(recent);
      const agrees = value => Math.abs(value - candidate) <= candidate * beatLimits.tolerance;
      if (recent.every(agrees)) {
        estimate = Math.max(minuteMs / beatLimits.maxBpm, Math.min(minuteMs / beatLimits.minBpm,
          medianBeat(this.intervals.filter(agrees))));
      }
    }
    if (!this.period) {
      this.index++;
      this.anchor = now;
      if (estimate) {
        this.period = estimate;
        this.matched = now;
      } else if (this.index % settings.stride === 0) {
        this.rawDue = now + Math.max(0, settings.offset);
      }
      return;
    }
    const steps = Math.round((now - this.anchor) / this.period);
    const expected = this.anchor + steps * this.period;
    if (estimate && Math.abs(estimate - this.period) > this.period * 0.12) {
      this.anchor = this.matched = now;
      this.index += steps;
      this.period = estimate;
    } else if (Math.abs(now - expected) <= this.period * beatLimits.tolerance) {
      this.matched = now;
      this.anchor = expected + 0.35 * (now - expected);
      this.index += steps;
      if (estimate) this.period += 0.3 * (estimate - this.period);
    }
  }
  grid(now, settings) {
    const position = this.index + (now - this.anchor - settings.offset) / this.period;
    const index = Math.floor(position / settings.stride + 1e-8) * settings.stride;
    const time = this.anchor + (index - this.index) * this.period + settings.offset;
    return {index, time, next:time + this.period * settings.stride};
  }
  sample(now, settings, audible) {
    let due = null, next = null;
    if (this.period) {
      const grid = this.grid(now, settings);
      if (grid.index >= 0 && grid.index > this.cueIndex && now - grid.time < Math.max(125, 1000 / settings.rate + 10)) {
        due = grid.time;
        this.cueIndex = grid.index;
      }
      next = grid.next;
    } else if (this.rawDue !== null) {
      if (now >= this.rawDue) { due = this.rawDue; this.rawDue = null; }
      else next = this.rawDue;
    }
    const accent = audible && due !== null && due - this.lastPulse >= beatLimits.minimumGap;
    if (accent) this.lastPulse = due;
    const fraction = 0.72 - 0.62 * settings.sharpness / 100;
    const decay = (this.period || 500) * fraction;
    return {pulse:Math.exp(-Math.max(0, now - this.lastPulse) / decay), next, accent};
  }
}
