"use strict";

// Infinity v1.3: five RGB entries per numbered page. The last page commits
// the complete 768-entry staging table to the selected external flash slot.
const savedSlot = 1;
const colorsPerPage = 5;
const tableSize = 768;
const tickMs = 250;
const maxSteps = 24;
const sequenceColors = [palettes[0][1], palettes[1][1], palettes[4][1]];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let liveStop = null;
let playingSaved = false;
let uploading = false;
let replayStep;

function displaySteps() {
  const list = el("sequenceColors");
  list.replaceChildren();
  sequenceColors.forEach((value, index) => {
    const step = make("div", "");
    step.className = "sequenceStep";
    const label = make("label", String(index + 1));
    const picker = Object.assign(document.createElement("input"), {type:"color", value});
    picker.setAttribute("aria-label", "Color " + (index + 1));
    picker.oninput = () => { sequenceColors[index] = picker.value; replayStep?.(); };
    const remove = make("button", "×");
    remove.setAttribute("aria-label", "Remove color " + (index + 1));
    remove.disabled = sequenceColors.length === 1;
    remove.onclick = () => { sequenceColors.splice(index, 1); displaySteps(); replayStep?.(); };
    label.append(picker);
    step.append(label, remove);
    list.append(step);
  });
  el("addStep").disabled = sequenceColors.length >= maxSteps;
}
function sequenceUi() {
  const connected = stick.state === "Connected";
  el("sequenceEditor").disabled = uploading;
  el("saveSequence").disabled = Boolean(liveStop);
  el("stopSequence").disabled = !connected || uploading || (!liveStop && !playingSaved);
  el("playSequence").textContent = el("saveSequence").checked ? "Save & play" : "Play sequence";
  el("sequenceHelp").textContent = el("saveSequence").checked
    ? "Saving replaces the previous sequence in slot 1. Keep the stick connected until verification finishes."
    : "Temporary playback loops while this tab stays open and connected.";
}
function progress(text) { el("sequenceStatus").textContent = text; }

function pageRGB(frames, page, count) {
  const start = (page - 1) * colorsPerPage;
  const bytes = new Uint8Array(count * 3);
  for (let i = 0; i < count && start + i < frames.length; ++i) bytes.set(frames[start + i], i * 3);
  return bytes;
}
async function readPage(response, page) {
  const bytes = await exchangeCommand(response, [0xff, 0xa9, savedSlot, page],
    b => b[0] === 0xff && b[1] === 0xa9 && b[2] === savedSlot && b[3] === page);
  if (bytes[4] !== colorsPerPage * 3 || bytes.length < 20) throw new Error("The lightstick returned an incomplete saved-color page.");
  return bytes.slice(5, 20);
}
async function matchesSaved(response, frames) {
  for (let page = 1; page <= Math.ceil(frames.length / colorsPerPage); page++) {
    const actual = await readPage(response, page);
    const expected = pageRGB(frames, page, Math.min(colorsPerPage, frames.length - (page - 1) * colorsPerPage));
    if (!expected.every((byte, i) => actual[i] === byte)) return false;
  }
  return true;
}
async function saveAndPlay(colors, stepMs) {
  const response = stick.characteristics.find(c => c.uuid === RESPONSE);
  if (!response || !(response.properties.notify || response.properties.indicate))
    throw new Error("Saved playback requires the lightstick’s response notifications. Temporary playback is available.");
  await stick.subscribe(response);
  const version = await exchangeCommand(response, [0xff, 0x18], b => b[0] === 0xff && b[1] === 0xb4);
  if (version[3] !== 1 || version[4] !== 3)
    throw new Error("This device did not return the v1.3 identification reply. Use temporary playback.");
  const frames = colors.flatMap(rgb => Array(stepMs / tickMs).fill(rgb));
  progress("Checking saved colors…");
  if (!await matchesSaved(response, frames)) {
    const pages = Math.ceil(tableSize / colorsPerPage);
    for (let page = 1; page <= pages; page++) {
      progress(`Uploading page ${page} of ${pages}…`);
      // The handler also reads one lookahead triplet, repeated on the next page.
      const packet = [0xff, 0xa5, savedSlot, page, ...pageRGB(frames, page, colorsPerPage + 1)];
      try {
        await exchangeCommand(response, packet, b => b[0] === 0xff && b[1] === 0xa5 && b[2] === page);
      } catch (error) {
        const outcome = page === pages ? "The slot may already have been replaced." : "The final save page was not sent.";
        throw new Error(`Upload stopped at page ${page}. ${outcome} ${error.message}`);
      }
    }
    progress("Verifying the saved colors…");
    // The final upload acknowledgment precedes completion of the flash write.
    // Poll by reading the slot. Only start the animation after a matching readback.
    const deadline = Date.now() + 15000;
    let verified = false;
    while (!verified && Date.now() < deadline) {
      await delay(350);
      verified = await matchesSaved(response, frames);
    }
    if (!verified) throw new Error("Slot 1 may have changed, but its colors could not be verified. Playback was not started.");
  }
  // FF A9 loads the saved slot into the playback bank. FF AC takes an
  // exclusive end index, a start index, a repeat count (zero loops) and brightness.
  const start = [0xff, 0xac, tickMs, 0, frames.length >> 8, frames.length & 255, 0, 0, 10];
  await exchangeCommand(response, start, b => b[0] === 0xff && b[1] === 0xac);
  playingSaved = true;
  progress("Slot 1 verified. The stick acknowledged the playback command.");
}
async function playLive() {
  const device = stick.device;
  const control = new AbortController();
  liveStop = control;
  temporaryPlayback = true;
  let wake, edited = false;
  replayStep = () => { edited = true; wake?.(); };
  const stopSleep = () => wake?.();
  control.signal.addEventListener("abort", stopSleep, {once:true});
  sequenceUi();
  refresh();
  try {
    let i = 0;
    while (!control.signal.aborted) {
      i %= sequenceColors.length;
      edited = false;
      await stick.write(frame("solid", [0, ...parseHex(sequenceColors[i].slice(1), 3), 10]));
      if (control.signal.aborted) break;
      progress(`Playing color ${i + 1} of ${sequenceColors.length}.`);
      if (!edited) await new Promise(resolve => {
        const timer = setTimeout(resolve, Number(el("stepTime").value));
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = null;
      if (!edited) i++;
    }
    if (stick.device === device && device.gatt.connected) {
      await stick.write(frame("off"));
      progress("Sequence stopped.");
    }
  } finally {
    liveStop = null;
    temporaryPlayback = false;
    replayStep = null;
    control.signal.removeEventListener("abort", stopSleep);
    sequenceUi();
  }
}
el("addStep").onclick = () => { if (sequenceColors.length < maxSteps) sequenceColors.push(el("color").value); displaySteps(); };
el("saveSequence").onchange = sequenceUi;
el("stepTime").onchange = () => replayStep?.();
el("playSequence").onclick = () => run(async () => {
  const colors = sequenceColors.map(value => parseHex(value.slice(1), 3));
  const stepMs = Number(el("stepTime").value);
  playingSaved = false;
  if (!el("saveSequence").checked) return playLive();
  uploading = true;
  sequenceUi();
  try { await saveAndPlay(colors, stepMs); }
  catch (error) { progress("Saved playback did not start."); throw error; }
  finally { uploading = false; sequenceUi(); }
});
el("stopSequence").onclick = () => {
  if (liveStop) { liveStop.abort(); return; }
  run(async () => {
    await stick.write(frame("off"));
    playingSaved = false;
    progress("Sequence stopped.");
    sequenceUi();
  });
};
document.addEventListener("lightstick-state", () => {
  if (stick.state === "Disconnected") {
    liveStop?.abort();
    playingSaved = false;
    progress("Disconnected.");
  }
  sequenceUi();
});
window.addEventListener("pagehide", () => liveStop?.abort());
displaySteps();
sequenceUi();
