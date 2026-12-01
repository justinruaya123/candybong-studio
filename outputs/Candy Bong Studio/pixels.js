"use strict";

const emulatorOrigin = "http://127.0.0.1:8766";
const useEmulator = location.origin === emulatorOrigin;
const offColor = "#000000";
const dots = [];
const draft = [];
let selectedPixel = -1;
let revision = 0;
let renderingPixels = false;

function displayDot(slot, color) {
  dots[slot].style.setProperty("--pixel", color);
  dots[slot].setAttribute("aria-label", dots[slot].dataset.position + ", " + (color === offColor ? "off" : color));
}

function selectPixel(slot) {
  if (selectedPixel >= 0) dots[selectedPixel].setAttribute("aria-pressed", "false");
  selectedPixel = slot;
  dots[slot].setAttribute("aria-pressed", "true");
  el("pixelOff").disabled = false;
  paintSelected();
}

function paintSelected() {
  const color = el("pixelColor").value;
  el("pixelHex").value = color.toUpperCase();
  if (selectedPixel < 0) return;
  draft[selectedPixel] = color;
  displayDot(selectedPixel, color);
  changedPixels();
}

function changedPixels() {
  revision++;
  const position = selectedPixel < 0 ? "Both rings cleared" : dots[selectedPixel].dataset.position;
  el("paintStatus").textContent = position + (useEmulator ? " · Rendering…" : " · Preview");
  if (useEmulator && !renderingPixels) void renderPixels();
}

async function renderPixels() {
  renderingPixels = true;
  let sent;
  try {
    do {
      sent = revision;
      const rgb = Uint8Array.from(draft.flatMap(color => Array.from(parseHex(color.slice(1), 3))));
      const response = await fetch("/emulator/frame", {
        method: "POST", headers: {"Content-Type": "application/octet-stream"}, body: rgb,
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw new Error("Emulator returned HTTP " + response.status);
      const rendered = new Uint8Array(await response.arrayBuffer());
      if (rendered.length !== rgb.length) throw new Error("Incomplete emulator frame");
      if (sent === revision) {
        dots.forEach((_, i) => displayDot(i, "#" + hex(rendered.slice(i * 3, i * 3 + 3)).replaceAll(" ", "").toLowerCase()));
        el("paintStatus").textContent = (selectedPixel < 0 ? "Both rings" : dots[selectedPixel].dataset.position) + " · Emulator output";
      }
    } while (sent !== revision);
  } catch (error) {
    el("paintStatus").textContent = "Preview only · " + error.message + ". Edit a pixel to retry.";
  } finally {
    renderingPixels = false;
    if (sent !== revision) void renderPixels();
  }
}

ringSizes.forEach((size, ring) => {
  const radius = ring === 0 ? 43 : 25;
  const name = ring === 0 ? "Outer" : "Mirror";
  for (let i = 0; i < size; i++) {
    const angle = 2 * Math.PI * i / size;
    const slot = dots.length;
    const dot = make("button", String(i + 1));
    dot.className = "pixelDot";
    dot.dataset.position = name + " " + (i + 1);
    dot.title = dot.dataset.position;
    dot.setAttribute("aria-pressed", "false");
    dot.style.left = (50 + radius * Math.sin(angle)) + "%";
    dot.style.top = (50 - radius * Math.cos(angle)) + "%";
    dot.onclick = () => selectPixel(slot);
    el("ringMap").append(dot);
    dots.push(dot);
    draft.push(offColor);
    displayDot(slot, offColor);
  }
});
el("pixelTarget").textContent = useEmulator ? "Firmware emulator · 12 outer LEDs / 10 mirror LEDs" : "Local preview · Stock Bluetooth controls the whole stick. ";
if (!useEmulator) {
  const link = make("a", "Open live emulator");
  link.href = emulatorOrigin + "/#pixels";
  link.target = "_blank";
  link.rel = "noopener";
  el("pixelTarget").append(link);
}
el("pixelColor").oninput = paintSelected;
el("pixelOff").disabled = true;
el("pixelOff").onclick = () => {
  if (selectedPixel < 0) return;
  draft[selectedPixel] = offColor;
  displayDot(selectedPixel, offColor);
  changedPixels();
};
el("clearPixels").onclick = () => {
  draft.fill(offColor);
  dots.forEach((dot, index) => { displayDot(index, offColor); dot.setAttribute("aria-pressed", "false"); });
  selectedPixel = -1;
  el("pixelOff").disabled = true;
  changedPixels();
};
if (location.hash === "#pixels") showPane("pixels");
if (useEmulator) void renderPixels();
