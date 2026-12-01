"use strict";

const sharedAudio = "browser:share";
const microphoneAudio = "browser:microphone";
const inputPrefix = "browser:input:";

function browserAudioSources(devices = []) {
  const choices = [];
  if (!window.AudioContext) return choices;
  if (navigator.mediaDevices?.getUserMedia) {
    choices.push(new Option("Default audio input", microphoneAudio));
    for (const device of devices) {
      if (device.kind === "audioinput" && device.label && device.deviceId && device.deviceId !== "default")
        choices.push(new Option(device.label, inputPrefix + device.deviceId));
    }
  }
  if (navigator.mediaDevices?.getDisplayMedia) choices.push(new Option("Share tab or system audio…", sharedAudio));
  return choices;
}

// Produce the same loudness, tone and onset measurements consumed by the local player.
function browserEnvelope(context, analyser) {
  const samples = new Float32Array(analyser.fftSize);
  const bins = new Float32Array(analyser.frequencyBinCount);
  const binHz = context.sampleRate / analyser.fftSize;
  const first = Math.ceil(40 / binHz), last = Math.min(bins.length - 1, Math.floor(4000 / binHz));
  const previous = new Float32Array(bins.length), tonePositions = new Float32Array(bins.length);
  for (let i = first; i <= last; i++) tonePositions[i] = Math.log(i * binHz / 100) / Math.log(2400 / 100);
  let energy = 0, position = 0, tone = 0.5, lastHit = -Infinity, floor = 0, lastTime = performance.now();
  return () => {
    analyser.getFloatTimeDomainData(samples);
    analyser.getFloatFrequencyData(bins);
    let sum = 0, power = 0, weightedTone = 0, flux = 0, weights = 0;
    for (const sample of samples) sum += sample * sample;
    for (let i = first; i <= last; i++) {
      const magnitude = 10 ** (bins[i] / 20);
      const weight = i * binHz < 220 ? 3 : 1;
      const spectrum = Math.log1p(magnitude * analyser.fftSize);
      flux += weight * Math.max(0, spectrum - previous[i]);
      weights += weight;
      previous[i] = spectrum;
      power += magnitude * magnitude;
      weightedTone += magnitude * magnitude * tonePositions[i];
    }
    flux /= weights;
    const now = performance.now(), dt = Math.max(1, now - lastTime);
    lastTime = now;
    const clamp = n => Math.min(1, Math.max(0, n));
    const level = clamp((10 * Math.log10(Math.max(1e-14, sum / samples.length)) + 60) / 48);
    const smooth = (value, target, ms) => value + (target - value) * -Math.expm1(-dt / ms);
    const beat = level > 0.12 && flux > Math.max(0.014, floor * 2.2) && now - lastHit >= 360;
    if (beat) lastHit = now;
    floor = smooth(floor, flux, 1000);
    energy = smooth(energy, level, level > energy ? 22 : 200);
    position = smooth(position, level, level > position ? 100 : 240);
    if (level && power) tone = smooth(tone, clamp(weightedTone / power), 45);
    return {energy, position, tone, beat, level:energy * 0.65 + Math.exp(-(now - lastHit) / 240) * 0.35, capturedMs:Date.now()};
  };
}

async function captureBrowserAudio(id, signal, onFrame) {
  const context = new AudioContext({latencyHint:"interactive"});
  let stream, timer;
  try {
    // Request capture in the click handler's activation. Audio stays in the analyser.
    const audio = {echoCancellation:false, noiseSuppression:false, autoGainControl:false};
    if (id.startsWith(inputPrefix)) audio.deviceId = {exact:id.slice(inputPrefix.length)};
    const capture = id === sharedAudio
      ? navigator.mediaDevices.getDisplayMedia({video:{displaySurface:"browser"}, audio:true, systemAudio:"include", selfBrowserSurface:"exclude"})
      : navigator.mediaDevices.getUserMedia({audio, video:false});
    const resume = context.resume();
    resume.catch(() => {}); // Permission can be dismissed while resume is pending.
    stream = await capture;
    signal.throwIfAborted();
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("No audio was shared. Enable Share tab audio or select an audio input.");
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0;
    source.connect(analyser);
    const read = browserEnvelope(context, analyser);
    await new Promise((resolve, reject) => {
      const ended = () => reject(new Error("Audio sharing ended. Start Music Sync to choose a source again."));
      for (const t of stream.getTracks()) t.addEventListener("ended", ended, {once:true, signal});
      signal.addEventListener("abort", resolve, {once:true});
      if (track.readyState === "ended") return ended();
      resume.then(() => {
        if (!signal.aborted && track.readyState === "live") timer = setInterval(() => onFrame(read()), 10);
      }, reject);
    });
  } catch (error) {
    if (error.name === "NotAllowedError") throw new Error("Audio permission was declined or sharing was canceled. Start Music Sync to try again.");
    throw error;
  } finally {
    clearInterval(timer);
    for (const track of stream?.getTracks() || []) track.stop();
    await context.close();
  }
}
