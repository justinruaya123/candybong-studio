"use strict";

(() => {
  const twice = () => ["#fcc89b", "#ff5fa2"].map(color => ({color, brightness:100}));
  const gradientKey = "candybong.musicGradient";
  const maxStops = 5;
  const previewInterval = 1000 / 24;
  const maxFrameAge = 200;
  const beatDeadlineMs = 80;
  const fadeLinkIntervals = 2;
  const defaultLinkIntervalMs = 15;
  const output = el("musicOutput"), toggle = el("musicToggle"), status = el("musicStatus");
  let stops = twice(), session = null, discovery = null, resumeDevice = null;
  const settingsKey = "candybong.musicTiming";
  const settings = {mode:"auto", bpm:120, stride:1, sharpness:50, strength:45, loudness:85,
    colorSource:"tone", colorSensitivity:150, brightnessSensitivity:150, gain:100, transition:100,
    rate:24, ceiling:100, offset:0, beatPriority:true};
  const sliders = [
    ["gain", "Input sensitivity", 0, 400, "%"],
    ["transition", "Color and brightness fade", 0, 400, " ms"],
    ["sharpness", "Pulse sharpness", 0, 100, "%"],
    ["strength", "Beat strength", 0, 100, "%"],
    ["loudness", "Loudness response", 0, 100, "%"],
    ["brightnessSensitivity", "Brightness sensitivity", 50, 400, "%"],
    ["colorSensitivity", "Color sensitivity", 50, 400, "%"],
    ["rate", "Refresh speed", 5, 57, " Hz"],
    ["ceiling", "Maximum brightness", 0, 100, "%"],
    ["offset", "Light timing offset", -150, 150, " ms"]
  ];
  let taps = [];
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey)) || {};
    if (saved.mode === "manual") settings.mode = "manual";
    if (typeof saved.beatPriority === "boolean") settings.beatPriority = saved.beatPriority;
    if (saved.colorSource === "loudness" || (!saved.colorSource && saved.rate)) settings.colorSource = "loudness";
    if ([1, 2, 4].includes(saved.stride)) settings.stride = saved.stride;
    for (const [key,,min,max] of [...sliders, ["bpm","",beatLimits.minBpm,beatLimits.maxBpm]]) {
      if (Number.isInteger(saved[key]) && saved[key] >= min && saved[key] <= max) settings[key] = saved[key];
    }
  } catch { /* Use defaults when local storage is unavailable. */ }
  function tempoLabel() {
    const period = session?.clock.period;
    const label = settings.mode === "manual" ? settings.bpm + " BPM · manual" :
      period ? Math.round(minuteMs / period) + " BPM · learned" : session ? "Listening for a beat" : "Waiting for audio";
    if (el("musicTempoStatus").textContent !== label) el("musicTempoStatus").textContent = label;
  }
  function tune(resetClock = false, anchor = null) {
    try { localStorage.setItem(settingsKey, JSON.stringify(settings)); } catch {}
    el("manualTempo").hidden = settings.mode !== "manual";
    if (session && resetClock) {
      session.clock.reset();
      if (settings.mode === "manual") session.clock.setManual(anchor ?? performance.now(), settings.bpm);
    }
    tempoLabel();
    if (session?.last) render(session);
  }
  el("musicMode").value = settings.mode;
  el("musicMode").onchange = e => { settings.mode = e.target.value; taps = []; tune(true); };
  el("musicColorSource").value = settings.colorSource;
  el("musicColorSource").onchange = e => { settings.colorSource = e.target.value; tune(); };
  el("musicStride").value = settings.stride;
  el("musicStride").onchange = e => { settings.stride = Number(e.target.value); tune(); };
  el("musicBeatPriority").checked = settings.beatPriority;
  el("musicBeatPriority").onchange = e => {
    settings.beatPriority = e.target.checked;
    if (session?.hardware && session.last) {
      cancelEdit();
      session.key = null;
    }
    tune();
  };
  const bpmInput = range(el("musicManualSpeed"), "musicBpm", "Manual tempo (BPM)", beatLimits.minBpm, beatLimits.maxBpm, settings.bpm);
  bpmInput.oninput = () => {
    if (!bpmInput.value || !bpmInput.validity.valid) return;
    settings.bpm = bpmInput.valueAsNumber;
    taps = [];
    tune(true);
  };
  el("musicTap").onclick = () => {
    const now = performance.now(), interval = now - taps.at(-1);
    if (interval < minuteMs / beatLimits.maxBpm * 0.9) return;
    if (interval > minuteMs / beatLimits.minBpm * 1.15) taps = [];
    taps.push(now);
    if (taps.length > beatLimits.history) taps.shift();
    if (taps.length >= 2) {
      const tapped = Math.round(minuteMs / medianBeat(taps.slice(1).map((t, i) => t - taps[i])));
      settings.bpm = Math.max(beatLimits.minBpm, Math.min(beatLimits.maxBpm, tapped));
      bpmInput.value = settings.bpm;
      bpmInput.parentNode.querySelector("output").value = settings.bpm;
    }
    tune(true, now);
    if (taps.length === 1) el("musicTempoStatus").textContent = "Tap again on the next beat";
  };
  for (const [key, label, min, max, unit] of sliders) {
    const group = key === "gain" ? "musicInputGain" : key === "colorSensitivity" ? "musicGradientShape" :
      key === "ceiling" || key === "offset" ? "musicCalibration" : "musicShape";
    const input = range(el(group), "music-" + key, label, min, max, settings[key]);
    const readout = input.parentNode.querySelector("output");
    readout.value = input.value + unit;
    input.addEventListener("input", () => {
      settings[key] = input.valueAsNumber;
      readout.value = input.value + unit;
      tune();
    });
  }
  tune();
  try {
    const saved = JSON.parse(localStorage.getItem(gradientKey));
    if (Array.isArray(saved) && saved.length >= 2 && saved.length <= maxStops) {
      const restored = saved.map(s => typeof s === "string" ? {color:s, brightness:100} : s);
      if (restored.every(s => s && /^#[0-9a-f]{6}$/i.test(s.color) && Number.isInteger(s.brightness) &&
          s.brightness >= 0 && s.brightness <= 100)) stops = restored;
    }
  } catch { /* Storage is optional. */ }

  function gradientAt(position) {
    const offset = position * (stops.length - 1);
    const index = Math.min(Math.floor(offset), stops.length - 2);
    const a = stops[index], b = stops[index + 1];
    const blend = (left, right) => left + (right - left) * (offset - index);
    const right = parseHex(b.color.slice(1), 3);
    const rgb = Array.from(parseHex(a.color.slice(1), 3), (v, i) => blend(v, right[i]));
    return {rgb, brightness:blend(a.brightness, b.brightness)};
  }
  function gradientChanged() {
    // Sample the combined color and dimming curves, including their midpoints.
    const samplesPerSegment = 8;
    const count = (stops.length - 1) * samplesPerSegment;
    const colors = Array.from({length:count + 1}, (_, i) => {
      const {rgb, brightness} = gradientAt(i / count);
      return "rgb(" + rgb.map(v => Math.round(v * brightness / 100)).join(",") + ")";
    });
    el("musicGradient").style.background = "linear-gradient(to right," + colors.join(",") + ")";
    try { localStorage.setItem(gradientKey, JSON.stringify(stops)); } catch {}
    if (session?.last) render(session);
  }
  function editStops() {
    const list = el("musicStops");
    list.replaceChildren();
    stops.forEach((stop, i) => {
      const row = make("div", "");
      row.className = "musicStop";
      const picker = Object.assign(document.createElement("input"), {type:"color", value:stop.color});
      picker.setAttribute("aria-label", "Gradient color " + (i + 1));
      picker.oninput = () => { stop.color = picker.value; gradientChanged(); };
      row.append(picker);
      const dimmer = range(row, "musicStopBrightness" + i, "Stop " + (i + 1) + " brightness", 0, 100, stop.brightness);
      const value = dimmer.parentNode.querySelector("output");
      value.value = stop.brightness + "%";
      dimmer.oninput = () => { stop.brightness = dimmer.valueAsNumber; value.value = stop.brightness + "%"; gradientChanged(); };
      if (stops.length > 2) {
        const remove = make("button", "×");
        remove.setAttribute("aria-label", "Remove gradient color " + (i + 1));
        remove.onclick = () => { stops.splice(i, 1); editStops(); };
        row.append(remove);
      }
      list.append(row);
    });
    el("musicAdd").disabled = stops.length >= maxStops;
    gradientChanged();
  }
  el("musicReset").onclick = () => { stops = twice(); editStops(); };
  el("musicAdd").onclick = () => {
    const {rgb, brightness} = gradientAt(1 - 0.5 / (stops.length - 1));
    const color = "#" + rgb.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
    stops.splice(-1, 0, {color, brightness:Math.round(brightness)});
    editStops();
  };

  function controls() {
    toggle.disabled = !resumeDevice && !session && (!output.value || busy || Boolean(discovery));
    toggle.textContent = resumeDevice ? "Cancel resume" : session ? "Stop Music Sync" : stick.state === "Connected" ? "Start Music Sync" : "Preview Music Sync";
    el("musicRefresh").disabled = el("musicInputs").disabled = Boolean(session || discovery || resumeDevice);
    output.disabled = Boolean(discovery);
  }
  async function post(route, body, signal) {
    // Windows can need a moment to release the previous capture when switching or reloading.
    for (let attempt = 0; ; attempt++) {
      const reply = await fetch(studioAudioApi + route, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body), signal});
      if (reply.status !== 409 || attempt >= 6) return reply;
      await delay(200);
    }
  }
  function sourceHint() {
    const hint = el("musicSourceHint");
    hint.hidden = Boolean(output.value && output.value !== sharedAudio);
    hint.textContent = output.value === sharedAudio
      ? "Start opens the browser’s screen-sharing picker. Choose the music tab and enable Share tab audio."
      : studioAudioApi ? "Choose a playback output or audio input." :
        "Show audio inputs lists microphones and virtual inputs. For a specific speaker or headset output, use Studio locally on Windows.";
  }
  async function listOutputs(requestAccess = false) {
    if (discovery || session) return;
    discovery = new AbortController();
    const previous = output.value;
    const media = navigator.mediaDevices;
    el("musicRefresh").hidden = !studioAudioApi;
    el("musicInputs").hidden = !(media?.enumerateDevices && media?.getUserMedia && window.AudioContext);
    controls();
    let inputs = [], devices = [], message = "";
    try {
      if (media?.enumerateDevices) {
        let permissionStream;
        try {
          if (requestAccess) {
            status.textContent = "Allow audio input access to see device names.";
            permissionStream = await media.getUserMedia({audio:true, video:false});
          }
          inputs = await media.enumerateDevices();
        } catch (error) {
          if (requestAccess) message = error.name === "NotAllowedError" ? "Audio input access was declined. Allow microphone access to list named inputs." : error.message;
        } finally {
          for (const track of permissionStream?.getTracks() || []) track.stop();
        }
      }
      if (studioAudioApi) {
        status.textContent = "Looking for Windows playback outputs…";
        const reply = await post("outputs", {}, AbortSignal.any([discovery.signal, AbortSignal.timeout(8000)]));
        if (reply.status === 409) throw new Error("Music Sync is open in another tab. Stop it there, then refresh.");
        if (!reply.ok) throw new Error("Start the Music Sync server, then refresh the outputs.");
        devices = await reply.json();
      }
    } catch (error) {
      message = error.name === "TypeError" ? "Studio’s audio server is unavailable. Start it and refresh the outputs." : error.message;
    } finally {
      const choices = [...devices.map(d => new Option(d.name + (d.default ? " (default)" : ""), d.id)), ...browserAudioSources(inputs)];
      const prompt = new Option("Choose an audio source…", "");
      prompt.disabled = true;
      output.replaceChildren(prompt, ...choices);
      output.value = choices.find(o => o.value === previous)?.value || devices.find(d => d.default)?.id || devices[0]?.id || "";
      status.textContent = message || (choices.length ? "" : "Audio capture is unavailable in this browser.");
      discovery = null;
      sourceHint();
      controls();
    }
  }

  function stop(message = "Music Sync stopped.", lightsOff = true) {
    if (resumeDevice) {
      resumeDevice = null;
      status.textContent = message;
      controls();
    }
    const current = session;
    if (!current) return;
    session = null;
    current.controller.abort();
    clearTimeout(current.watchdog);
    clearTimeout(current.cueTimer);
    cancelAnimationFrame(current.previewFrame);
    if (current.hardware && current.attempt === stick.attempt) {
      cancelEdit();
      if (lightsOff) scheduleEdit(() => stick.write(frame("off")), true);
    }
    musicPreview = null;
    drawPreview();
    el("musicLevel").value = 0;
    el("musicLevelText").textContent = "0%";
    el("musicGradient").style.removeProperty("--position");
    status.textContent = message;
    el("musicDelivery").hidden = true;
    tempoLabel();
    controls();
  }
  function queuePreview(current) {
    if (current.previewFrame || document.hidden) return;
    function paint(now) {
      current.previewFrame = 0;
      if (session !== current || document.hidden) return;
      if (now - current.previewAt < previewInterval) {
        current.previewFrame = requestAnimationFrame(paint);
        return;
      }
      current.previewAt = now;
      drawPreview();
    }
    current.previewFrame = requestAnimationFrame(paint);
  }
  function render(current) {
    clearTimeout(current.cueTimer);
    const now = performance.now(), state = current.last;
    const interval = 1000 / settings.rate;
    const remaining = interval - (now - current.painted);
    const schedule = ms => setTimeout(() => { if (session === current) render(current); }, Math.max(1, Math.ceil(ms)));
    const priority = settings.beatPriority;
    if (!priority && remaining > 0) {
      current.cueTimer = schedule(remaining);
      return;
    }
    const fresh = now - current.received < maxFrameAge;
    const signal = musicMeter(state.level, settings.gain);
    const audible = fresh && signal > 0.035;
    const {pulse, next, accent} = current.clock.sample(now, settings, audible);
    const beat = priority && settings.strength > 0 && accent && now - current.clock.lastPulse <= beatDeadlineMs;
    const untilBeat = priority && settings.strength > 0 && audible && next !== null ? next - now : Infinity;
    if (remaining > 0 && !beat) {
      current.cueTimer = schedule(Math.min(remaining, untilBeat));
      return;
    }
    const elapsed = now - current.painted;
    current.painted = now;
    const energy = musicMeter(current.energy, settings.gain);
    const captured = Math.round(100 * energy);
    if (el("musicLevel").value !== captured) {
      el("musicLevel").value = captured;
      el("musicLevelText").textContent = captured + "%";
    }
    if (audible)
      current.cueTimer = schedule(priority ? Math.min(interval, untilBeat) :
        next === null ? interval : Math.max(interval, Math.min(2 * interval, next - now)));
    const source = settings.colorSource === "tone" ? "tone" : "position";
    const sourceValue = source === "tone" ? (state.tone ?? 0.5) : musicMeter(state.position, settings.gain);
    const center = source === "tone" ? current.centers.tone : musicMeter(current.centers.position, settings.gain);
    const position = musicSensitivity(sourceValue, center, settings.colorSensitivity);
    const target = gradientAt(position);
    const targetLevel = target.brightness / 100 * musicBrightness(energy, signal, pulse, settings,
      musicMeter(current.centers.energy, settings.gain));
    const fade = (previous, value) => musicTransition(previous, value, elapsed, settings.transition);
    const rgb = target.rgb.map((v, i) => fade(current.rgb?.[i] ?? v, v));
    // Let the attack land on its cue. Color and the decay still follow the chosen fade.
    const wash = beat ? target.brightness / 100 * musicBrightness(energy, signal, 0, settings,
      musicMeter(current.centers.energy, settings.gain)) : targetLevel;
    const faded = fade(current.level ?? 0, targetLevel);
    const attackLevel = beat ? Math.min(targetLevel, (current.level ?? 0) + (targetLevel - wash)) : 0;
    const level = settings.gain === 0 ? 0 : Math.min(settings.ceiling / 100, Math.max(faded, attackLevel));
    current.rgb = rgb;
    current.level = level;
    const previewKey = [...rgb.map(Math.round), Math.round(level * 100)].join();
    if (current.previewKey !== previewKey) {
      current.previewKey = previewKey;
      musicPreview = {rgb, level};
      queuePreview(current);
    }
    el("musicGradient").style.setProperty("--position", (position * 100) + "%");
    if (!current.hardware) return;
    if (now - current.rateSince >= 1000) {
      const meter = el("musicDelivery");
      meter.hidden = false;
      meter.textContent = (1000 * current.writes / (now - current.rateSince)).toFixed(1) + " color writes/s · " + settings.rate + " Hz target";
      if (state.bleIntervalMs) meter.textContent += " · " + state.bleIntervalMs + " ms BLE interval";
      if (settings.beatPriority) meter.textContent += " · " + current.skipped + " updates skipped";
      if (current.writes) {
        if (current.timedWrites) meter.textContent += " · " + Math.round(current.dispatchTime / current.timedWrites) + " ms capture to send";
        meter.textContent += " · " + Math.round(current.writeTime / current.writes) + " ms write call";
      }
      meter.title = "Capture to send starts when the audio source reports the sample. Write time ends when the Bluetooth API completes.";
      current.rateSince = now;
      current.writes = current.skipped = 0;
      current.writeTime = current.dispatchTime = current.timedWrites = 0;
    }
    const channels = musicSolid(rgb, level);
    const key = channels.join();
    if (key === current.key) return;
    const blackout = !channels[3] && (!signal || !settings.gain || !settings.ceiling);
    // A write without response may complete while its packet is still in the
    // controller. Pace fades by the link interval and leave room for the next cue.
    const linkGap = (state.bleIntervalMs || defaultLinkIntervalMs) * fadeLinkIntervals;
    const reserve = Math.min((current.clock.period || beatLimits.minimumGap) / 2,
      Math.max(current.fadeWriteMs, linkGap));
    if (priority && !beat && !blackout &&
        (activeEdit || liveEdit || busy || untilBeat <= reserve || now - current.sentAt < linkGap)) {
      current.skipped++;
      return;
    }
    current.key = key;
    const deadline = beat ? current.clock.lastPulse + beatDeadlineMs : Infinity;
    scheduleEdit(async () => {
      if (current !== session || current.attempt !== stick.attempt) return;
      try {
        const age = Date.now() - state.capturedMs;
        if ((age > maxFrameAge && channels[3] > 0) || performance.now() > deadline) {
          current.key = null;
          current.skipped++;
          return;
        }
        const started = performance.now();
        current.sentAt = started;
        await stick.write(frame("solid", [0, ...channels, 0]), stick.command, {streaming:true});
        const duration = performance.now() - started;
        if (priority && !beat && !blackout) current.fadeWriteMs = Math.max(duration, current.fadeWriteMs * 0.85);
        current.writeTime += duration;
        if (Number.isFinite(age) && age >= 0) {
          current.dispatchTime += age;
          current.timedWrites++;
        }
        current.writes++;
      }
      catch (error) { if (session === current) stop("Bluetooth write failed: " + error.message, false); }
    }, true);
  }
  function acceptFrames(current, frames) {
    if (current !== session) return;
    const state = frames.at(-1);
    const now = performance.now();
    const wallNow = Date.now();
    const attack = frames.findLast(f => f.beat && (!f.capturedMs || wallNow - f.capturedMs < maxFrameAge));
    const hit = Boolean(attack);
    const hitTime = hit ? now - Math.max(0, wallNow - (attack.capturedMs ?? wallNow)) : now;
    if (settings.mode === "auto") {
      current.clock.expire(now);
      if (hit) current.clock.observe(hitTime, settings);
    } else if (current.clock.period === null && state.level > 0.035) {
      current.clock.setManual(taps.at(-1) ?? now, settings.bpm);
    }
    // Older audio servers combine RMS energy and a fixed 240 ms onset envelope.
    if (hit) current.lastAttack = hitTime;
    const originalPulse = Math.exp(-(now - current.lastAttack) / 240);
    current.energy = state.energy ?? Math.max(0, Math.min(1, (state.level - 0.35 * originalPulse) / 0.65));
    if (current.last && state.level > 0.035) {
      const blend = -Math.expm1(-(now - current.received) / sensitivityWindowMs);
      for (const [key, value] of [["energy", current.energy], ["position", state.position], ["tone", state.tone]]) {
        if (Number.isFinite(value)) current.centers[key] += (value - current.centers[key]) * blend;
      }
    }
    current.received = now;
    tempoLabel();
    const message = state.level < 0.015 ? "Listening · waiting for music" : current.hardware ? "Syncing · lightstick connected" : "Previewing · lightstick disconnected";
    if (status.textContent !== message) status.textContent = message;
    if (current.hardware && !current.last) { playingSaved = false; sequenceUi(); }
    current.last = state;
    render(current);
  }
  async function start() {
    if (busy || !output.value) return;
    const current = {controller:new AbortController(), clock:new MusicBeatClock(), attempt:stick.attempt,
      hardware:stick.state === "Connected", lastAttack:-Infinity, received:0, painted:-Infinity,
      centers:{tone:0.5, position:0.5, energy:0.5}, writes:0, timedWrites:0, dispatchTime:0, writeTime:0,
      skipped:0, sentAt:-Infinity, fadeWriteMs:0,
      previewAt:-Infinity, rateSince:performance.now()};
    session = current;
    tempoLabel();
    controls();
    status.textContent = "Opening " + output.selectedOptions[0].text + "…";
    const watchdog = () => {
      clearTimeout(current.watchdog);
      current.watchdog = setTimeout(() => { if (session === current) stop("The audio output stopped responding. Refresh the outputs and try again."); }, 8000);
    };
    try {
      if (output.value === sharedAudio || output.value === microphoneAudio || output.value.startsWith(inputPrefix)) {
        current.browserCapture = true;
        await captureBrowserAudio(output.value, current.controller.signal, frame => acceptFrames(current, [frame]));
        return;
      }
      watchdog();
      const reply = await post("stream", {id:output.value, stickName:current.hardware ? stick.device.name : undefined}, current.controller.signal);
      if (!reply.ok) throw new Error(reply.status === 409 ? "Audio is in use by another Music Sync session." : "Could not open this audio output. Refresh and select it again.");
      const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (current === session) {
        const {done, value} = await reader.read();
        if (done) throw new Error("The audio stream ended. Refresh the outputs and try again.");
        if (current !== session) return;
        watchdog();
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop();
        if (!lines.length) continue;
        const frames = lines.map(line => JSON.parse(line));
        acceptFrames(current, frames);
      }
    } catch (error) { if (current === session) stop(error.message); }
  }
  toggle.onclick = () => session || resumeDevice ? stop() : void start();
  output.onchange = () => {
    sourceHint();
    if (session) {
      stop();
      if (output.value !== sharedAudio) void start();
    } else if (resumeDevice) stop();
    controls();
  };
  el("musicRefresh").onclick = () => listOutputs();
  el("musicInputs").onclick = () => listOutputs(true);
  document.addEventListener("studio-pane", e => {
    if (e.detail === "music") { if (!session) void listOutputs(); }
    else stop();
  });
  document.addEventListener("lightstick-state", () => {
    if (session && (session.attempt !== stick.attempt || session.hardware !== (stick.state === "Connected"))) {
      const retry = !session.browserCapture && session.hardware && stick.recoveryDevice;
      stop(retry ? "Bluetooth link lost. Music Sync will resume after reconnection." :
        "Connection changed. Start Music Sync to use the current output.", false);
      resumeDevice = retry || null;
    } else if (resumeDevice && stick.device === resumeDevice && stick.state === "Connected") {
      resumeDevice = null;
      void start();
    } else if (resumeDevice && stick.recoveryDevice !== resumeDevice) {
      stop("Automatic reconnection ended. Reconnect the lightstick to start Music Sync.");
    }
    controls();
  });
  document.addEventListener("studio-controls", controls);
  window.addEventListener("pagehide", () => stop("", false));
  editStops();
  if (location.hash === "#music") showPane("music");
})();
