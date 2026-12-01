"use strict";
const el = id => document.getElementById(id);
const make = (tag, text) => Object.assign(document.createElement(tag), {textContent: text});
const palettes = [["Coral", "#ff6b6b"], ["Pink", "#fa94cd"], ["Lemon", "#ffe990"], ["Mint", "#8ae6af"], ["Periwinkle", "#99adff"]];
const effectSpecs = {
  animation: ["Animation", [["id", "Animation ID", 1, 9, 1], ["speed", "Speed", 0, 255, 16]]],
  shift: ["TWICE color shift", [["shift", "Shift", 1, 255, 1]]],
  blink: ["Blink color", [["speed", "Speed", 0, 255, 16]]],
  fade: ["Fade color", [["speed", "Speed", 0, 255, 16]]],
  slowFade: ["Slow fade color", [["speed", "Speed", 0, 255, 16]]],
  random: ["Random color blink", [["speed", "Speed", 0, 255, 16]]],
  spin: ["Outer-ring rotation · white mirror", [["speed", "Rotation speed", 0, 3, 1], ["brightness", "Brightness", 0, 10, 3]]]
};
const rgbEffects = new Set(["blink", "fade", "slowFade"]);
let busy = false;
let eventCount = 0;
const pixelCommand = [0xff, 0xf1];
const ringSizes = [12, 10];
let pixelSession = null;
const stick = new Lightstick(refresh, record);
const liveIntervalMs = 65;
let liveEdit = null;
let editTimer;
let activeEdit;
let temporaryPlayback = false;

function cancelEdit() {
  clearTimeout(editTimer);
  editTimer = undefined;
  liveEdit = null;
}
function scheduleEdit(action, immediate = false) {
  if (stick.state !== "Connected" || (busy && !temporaryPlayback)) return;
  liveEdit = {action, session: stick.attempt, immediate};
  if (temporaryPlayback) liveStop.abort();
  armEdit();
}
function armEdit() {
  if (!liveEdit || busy || activeEdit) return;
  if (liveEdit.immediate) {
    clearTimeout(editTimer);
    void flushEdit();
  } else if (editTimer === undefined) editTimer = setTimeout(flushEdit, liveIntervalMs);
}
async function flushEdit() {
  editTimer = undefined;
  if (!liveEdit || busy || activeEdit) return;
  const {action, session} = liveEdit;
  liveEdit = null;
  if (stick.state !== "Connected" || session !== stick.attempt) return;
  activeEdit = Promise.resolve().then(action);
  try { await activeEdit; }
  catch (error) { if (session === stick.attempt) { notice(error.message); record(error.message); } }
  finally { activeEdit = null; armEdit(); }
}
function record(message) {
  const item = make("li", new Date().toLocaleTimeString() + "  " + message);
  el("events").prepend(item);
  if (el("events").children.length > 100) el("events").lastElementChild.remove();
  el("logCount").textContent = ++eventCount + (eventCount === 1 ? " event" : " events");
}
function notice(message = "") {
  el("notice").textContent = message;
  el("notice").hidden = !message;
}
async function run(action, success) {
  if (busy) return;
  cancelEdit();
  busy = true;
  refresh();
  notice();
  try { if (activeEdit) await activeEdit.catch(() => {}); await action(); if (success) notice(success); }
  catch (error) { notice(error.message); record(error.message); }
  finally { busy = false; refresh(); armEdit(); }
}
function refresh() {
  const connected = stick.state === "Connected";
  const remembered = stick.remembered && stick.state === "Disconnected";
  const previous = stick.lastId && stick.state === "Disconnected";
  let status = stick.state === "Pairing" ? "Waiting for device selection" : stick.state;
  if (remembered || previous) status = stick.otherTab ? "In another Studio tab" : "Previously used · Disconnected";
  el("status").textContent = status;
  el("status").dataset.ready = connected;
  el("endpointHint").textContent = connected ? "Connected to " + (stick.device.name || "Candy Bong Infinity") + ". Available operations are reported by the device." : "Power on your Infinity and open the Bluetooth picker. Select TWICE Candybong or TWICE LightStick, then click Pair, even if the row says Paired.";
  const labels = {Connected:" Disconnect", Pairing:" Choose in Bluetooth picker…", Reconnecting:" Reconnecting…", Connecting:" Connecting…", "Discovering services":" Discovering services…"};
  el("pair").lastChild.textContent = labels[stick.state] || (remembered || previous ? " Reconnect lightstick" : " Pair lightstick");
  if (remembered) el("endpointHint").textContent = "Studio remembers " + (stick.remembered.name || "your lightstick") + ". Reconnect to open its Bluetooth control service.";
  else if (previous) el("endpointHint").textContent = "Select Reconnect lightstick and choose your stick again in this browser’s Bluetooth picker.";
  if (previous && stick.otherTab) el("endpointHint").textContent = "Another Studio tab has this lightstick open. Use that tab, or disconnect there before reconnecting here.";
  el("pair").disabled = busy || (!connected && stick.state !== "Disconnected");
  el("chooseStick").hidden = !remembered;
  el("chooseStick").disabled = busy;
  for (const button of document.querySelectorAll(".tx")) button.disabled = busy || !connected;
  if (!connected) {
    cancelEdit();
    pixelSession = null;
    el("pixelStatus").textContent = "";
  }
  const pixelReady = connected && pixelSession === stick.attempt;
  el("pixelControls").hidden = !pixelReady;
  el("pixelControls").disabled = !pixelReady || busy;
  for (const input of document.querySelectorAll("#lighting input, #lighting select, #swatches button, #effects input, #effects select"))
    input.disabled = busy && !temporaryPlayback;
  renderEndpoints();
  document.dispatchEvent(new Event("studio-controls"));
}
function range(parent, id, labelText, min, max, value) {
  const row = make("div", "");
  row.className = "range";
  const label = make("label", labelText);
  const output = make("output", value);
  const input = document.createElement("input");
  Object.assign(input, {type: "range", id, min, max, value});
  label.htmlFor = id;
  output.htmlFor = id;
  input.addEventListener("input", () => output.value = input.value);
  label.append(output);
  row.append(label, input);
  parent.append(row);
  return input;
}
function refreshColor() {
  const value = el("color").value.toUpperCase();
  el("hex").textContent = value;
  for (const btn of el("swatches").children) btn.setAttribute("aria-pressed", btn.dataset.color === value);
  if (el("effectColor")) el("effectColor").value = value;
  drawPreview();
}
const lightImage = el("product");
const preview = document.createElement("canvas");
preview.setAttribute("role", "img");
preview.setAttribute("aria-label", "Approximate RGB color and brightness preview");
lightImage.after(preview);
let sourcePixels;
let musicPreview = null;
function drawPreview() {
  if (!sourcePixels) return;
  const [red, green, blue] = musicPreview?.rgb || parseHex(el("color").value.slice(1), 3);
  const bright = musicPreview?.level ?? Number(el("brightness").value) / Number(el("brightness").max);
  const ctx = preview.getContext("2d");
  const result = new ImageData(new Uint8ClampedArray(sourcePixels.data), preview.width, preview.height);
  const data = result.data;
  for (let i = 0; i < data.length; i += 4) {
    // Use the original red illumination as a mask, retaining neutral reflections and the backdrop.
    const energy = Math.max(0, data[i] - Math.max(data[i + 1], data[i + 2]) - 10);
    if (!energy) continue;
    data[i] += energy * (bright * red - 255) / (255 - 107);
    data[i+1] += energy * (bright * green - 107) / (255 - 107);
    data[i+2] += energy * (bright * blue - 107) / (255 - 107);
  }
  ctx.putImageData(result, 0, 0);
}
function loadPreview() {
  // Some browsers isolate adjacent local files. Keep the illustration visible if pixels cannot be read.
  if (!lightImage.naturalWidth) return;
  preview.width = preview.height = 560;
  const ctx = preview.getContext("2d", {willReadFrequently:true});
  ctx.drawImage(lightImage, 0, 0, preview.width, preview.height);
  try { sourcePixels = ctx.getImageData(0, 0, preview.width, preview.height); }
  catch { preview.hidden = true; return; }
  drawPreview();
}
function showPane(name) {
  lightImage.closest("figure").hidden = name === "pixels";
  el("pixelFigure").hidden = name !== "pixels";
  for (const button of document.querySelectorAll("[data-pane]")) {
    const active = button.dataset.pane === name;
    button.setAttribute("aria-pressed", active);
    el(button.dataset.pane).hidden = !active;
  }
  document.dispatchEvent(new CustomEvent("studio-pane", {detail:name}));
}
function renderEffect() {
  const mode = el("effectMode").value;
  const fields = el("effectFields");
  fields.replaceChildren();
  if (rgbEffects.has(mode)) {
    const label = make("label", "Effect color");
    const picker = Object.assign(document.createElement("input"), {type:"color", id:"effectColor", value:el("color").value});
    picker.oninput = () => { el("color").value = picker.value; refreshColor(); };
    label.append(picker);
    fields.append(label);
  }
  for (const [id, name, min, max, value] of effectSpecs[mode][1]) range(fields, "fx-" + id, name, min, max, value);
  if (mode === "spin") {
    const help = make("p", "0 holds the two-color pattern still. Speeds 1–3 rotate the outer ring from slow to fast. Brightness affects both rings.");
    help.className = "small";
    fields.append(help);
  }
}
function effectPacket() {
  const mode = el("effectMode").value;
  const params = effectSpecs[mode][1].map(([id]) => Number(el("fx-" + id).value));
  if (mode === "spin") return frame(mode, params);
  if (mode === "random") return frame(mode, [0, 0, 0, 0, ...params]);
  const rgb = rgbEffects.has(mode) ? parseHex(el("color").value.slice(1), 3) : [];
  return frame(mode, [0, ...rgb, ...params]);
}
function renderEndpoints() {
  const target = el("endpoints");
  // Preserve data entry and focus while an operation runs.
  if (target._source !== stick.characteristics) {
    target._source = stick.characteristics;
    target.replaceChildren();
    for (const c of stick.characteristics) {
      const row = make("div", "");
      row.className = "endpoint";
      const name = endpointName(c);
      const flags = ["read", "write", "writeWithoutResponse", "notify", "indicate"].filter(key => c.properties[key]);
      row.append(make("b", name), make("p", flags.join(" · ")), make("code", c.uuid), make("p", "Service " + c.service.uuid));
      function button(label, action) {
        const btn = make("button", label);
        btn.className = "tx";
        btn.onclick = () => run(action);
        row.append(btn);
        return btn;
      }
      if (c.properties.read) button("Read", async () => record(`READ · ${name} · ${hex(viewBytes(await c.readValue()))}`));
      if (c.properties.notify || c.properties.indicate) {
        const btn = button("", () => stick.toggleNotifications(c));
        btn._characteristic = c;
        btn.classList.add("notify");
      }
      if (c.uuid !== COMMAND && canWrite(c) && c.service.uuid === NUS) {
        const label = make("label", "Data in hex");
        const input = document.createElement("input");
        input.placeholder = "01 02";
        label.append(input);
        row.append(label);
        button("Write data", () => stick.write(parseHex(input.value, 20), c));
      }
      if (c.uuid === COMMAND) row.append(make("p", "Use Lighting, Effects, Echo test, or Firmware-update mode to send commands."));
      target.append(row);
    }
  }
  for (const btn of target.querySelectorAll("button")) btn.disabled = busy || stick.state !== "Connected";
  for (const btn of target.querySelectorAll(".notify")) btn.textContent = stick.listeners.has(btn._characteristic) ? "Stop notifications" : "Listen";
}
for (const b of document.querySelectorAll("[data-pane]")) b.onclick = () => showPane(b.dataset.pane);
for (const [name, color] of palettes) {
  const b = make("button", "");
  b.title = name;
  b.setAttribute("aria-label", name);
  b.style.setProperty("--swatch", color);
  b.dataset.color = color.toUpperCase();
  b.onclick = () => { el("color").value = color; refreshColor(); updateLighting(); };
  el("swatches").append(b);
}
range(el("brightnessField"), "brightness", "Brightness", 0, 10, 10).addEventListener("input", drawPreview);
range(el("paletteField"), "palette", "Palette index", 0, 27, 0);
el("lightMode").onchange = () => {
  const palette = el("lightMode").value === "palette";
  el("picker").hidden = el("brightnessField").hidden = palette;
  el("paletteField").hidden = !palette;
};
for (const [key,[name]] of Object.entries(effectSpecs)) el("effectMode").add(new Option(name, key));
el("effectMode").onchange = renderEffect;
el("color").oninput = refreshColor;
function updateLighting() {
  const packet = el("lightMode").value === "palette"
    ? frame("palette", [0, Number(el("palette").value)])
    : frame("solid", [0, ...parseHex(el("color").value.slice(1), 3), Number(el("brightness").value)]);
  scheduleEdit(() => stick.write(packet));
}
function updateEffect() {
  const packet = effectPacket();
  scheduleEdit(() => stick.write(packet));
}
el("lighting").addEventListener("input", e => { if (e.target.tagName !== "SELECT") updateLighting(); });
el("lightMode").addEventListener("change", updateLighting);
el("effectFields").addEventListener("input", updateEffect);
el("effectMode").addEventListener("change", updateEffect);
el("pair").onclick = () => run(() => stick.state === "Connected" ? stick.disconnect("Disconnected by user.") : stick.pair(stick.remembered));
el("chooseStick").onclick = () => run(() => stick.pair());
window.addEventListener("pagehide", () => stick.leavePage());
window.addEventListener("pageshow", () => {
  if (navigator.bluetooth && stick.state === "Disconnected") run(() => stick.restore());
});
window.addEventListener("focus", () => stick.checkOtherTab());
for (const mode of ["on","off"]) el(mode).onclick = () => run(() => stick.write(frame(mode)), "Light command sent.");
el("echo").onclick = () => run(() => stick.write(frame("echo", parseHex(el("echoBytes").value, 18, true))), "Echo sent. Check the connection log for a reply.");
for (const [index, id] of ["outerPixel", "innerPixel"].entries()) {
  for (let value = 1; value <= ringSizes[index]; value++) el(id).add(new Option(value, value));
}
// The response can arrive before the write promise resolves. Install both
// listeners first and release them even after a timeout or a disconnect.
async function exchangeCommand(response, packet, matches, timeoutMs = 3000) {
  const device = stick.device;
  let timer, received, dropped;
  const reply = new Promise((resolve, reject) => {
    received = event => {
      const bytes = viewBytes(event.target.value);
      if (matches(bytes)) resolve(bytes.slice());
    };
    dropped = () => reject(new Error("The lightstick disconnected while waiting for a command reply."));
    response.addEventListener("characteristicvaluechanged", received);
    device.addEventListener("gattserverdisconnected", dropped);
    timer = setTimeout(() => reject(new Error("The lightstick did not acknowledge " + hex(packet.slice(0, 2)) + ".")), timeoutMs);
  });
  try {
    const [,bytes] = await Promise.all([stick.write(Uint8Array.from(packet)), reply]);
    return bytes;
  } finally {
    clearTimeout(timer);
    response.removeEventListener("characteristicvaluechanged", received);
    device.removeEventListener("gattserverdisconnected", dropped);
  }
}
async function pixelRequest(parameters, expected) {
  const session = stick.attempt;
  const response = stick.characteristics.find(c => c.uuid === RESPONSE);
  if (!response || !(response.properties.notify || response.properties.indicate))
    throw new Error("Pixel control needs a Bluetooth response endpoint with notifications.");
  await stick.subscribe(response);
  const reply = [...pixelCommand, ...expected];
  await exchangeCommand(response, [...pixelCommand, ...parameters],
    bytes => bytes.length === reply.length && bytes.every((value, i) => value === reply[i]));
  if (session !== stick.attempt) throw new Error("The lightstick connection changed.");
  return session;
}
el("checkPixels").onclick = () => run(async () => {
  pixelSession = null;
  el("pixelStatus").textContent = "Checking firmware…";
  try {
    pixelSession = await pixelRequest([], [0, ...ringSizes]);
    el("pixelStatus").textContent = "Two-pixel control available.";
  } catch (error) {
    if (stick.state === "Connected")
      el("pixelStatus").textContent = "Pixel support unconfirmed. Stock v1.3 does not support this command.";
    throw error;
  }
});
el("pixelControls").onchange = () => scheduleEdit(async () => {
  if (pixelSession !== stick.attempt) throw new Error("Check pixel support on this connection first.");
  const pair = [Number(el("outerPixel").value), Number(el("innerPixel").value)];
  el("pixelStatus").textContent = "";
  await pixelRequest(pair, [1, ...pair]);
  el("pixelStatus").textContent = `Firmware acknowledged outer LED ${pair[0]} and mirror LED ${pair[1]}.`;
});
el("dfu").onclick = () => {
  if (confirm("Hold the physical power button. Send the command to restart this lightstick in firmware-update mode?"))
    run(() => stick.write(new TextEncoder().encode("@dfu"), stick.command, {expectDisconnect:true}), "Update-mode command sent.");
};
renderEffect();
refreshColor();
refresh();
if (lightImage.complete) loadPreview(); else lightImage.addEventListener("load", loadPreview);
if (!window.isSecureContext || !navigator.bluetooth) notice("Pairing requires Chrome or Edge with Web Bluetooth on HTTPS or localhost.");
