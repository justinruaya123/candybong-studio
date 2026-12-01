"use strict";

const NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const COMMAND = NUS.replace("0001-", "0002-");
const RESPONSE = NUS.replace("0001-", "0003-");
const DATA = NUS.replace("0001-", "0004-");
const PROFILE_DATA = "00001103-d102-11e1-9b23-00025b00a5a5";
const PERMITTED_SERVICES = [NUS, "battery_service", "device_information"];
const CONNECT_RETRY_DELAYS_MS = [1000, 2000];
const CONNECT_TIMEOUT_MS = 20000;
const GATT_TIMEOUT_MS = 5000;
const RECONNECT_DELAY_MS = 1000;
const LAST_STICK = "candybong.lastDevice";
const RESUME_STICK = "candybong.resumeDevice";
const PACKET = {
  on: 0x11, off: 0x12, shift: 0x13, animation: 0x14, palette: 0x15,
  blink: 0xe1, fade: 0xe2, slowFade: 0xe3, random: 0xe4,
  solid: 0xe6, spin: 0xe7, echo: 0xe9
};
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join(" ").toUpperCase();
const viewBytes = view => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
function parseHex(text, limit, allowEmpty = false) {
  const compact = text.replace(/\s/g, "");
  if ((!allowEmpty && !compact.length) || !/^(?:[0-9a-f]{2})*$/i.test(compact) || compact.length > limit * 2)
    throw new Error(`Enter complete hexadecimal byte pairs, up to ${limit} bytes.`);
  return Uint8Array.from(compact.match(/../g) || [], pair => parseInt(pair, 16));
}
function frame(mode, bytes = []) {
  if (!Object.hasOwn(PACKET, mode) || Array.from(bytes).some(n => !Number.isInteger(n) || n < 0 || n > 255))
    throw new Error("Invalid command or byte value.");
  return Uint8Array.of(0xff, PACKET[mode], ...bytes);
}
function endpointName(c) {
  if (c.uuid === COMMAND) return "Command";
  if (c.uuid === RESPONSE) return "Response";
  if ([DATA, PROFILE_DATA].includes(c.uuid)) return "Data";
  return c.uuid === BluetoothUUID.getCharacteristic("battery_level") ? "Battery level" : "Characteristic";
}
function canWrite(c) { return c && (c.properties.write || c.properties.writeWithoutResponse); }
async function timedGatt(operation, label) {
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new DOMException(label + " timed out.", "TimeoutError")), GATT_TIMEOUT_MS);
    });
    return await Promise.race([operation, deadline]);
  } finally { clearTimeout(timer); }
}

class Lightstick {
  constructor(update, record) {
    this.update = update;
    this.record = record;
    this.state = "Disconnected";
    this.remembered = null;
    this.lastId = null;
    this.otherTab = false;
    this.attempt = 0;
    this.characteristics = [];
    this.listeners = new Map();
    this.disconnectEvent = event => {
      if (event.target === this.device && !this.device.gatt.connected) this.lostLink("Device disconnected.");
    };
  }
  setState(value) {
    this.state = value;
    this.update();
    document.dispatchEvent(new Event("lightstick-state"));
  }
  async restore() {
    if (this.state !== "Disconnected" || !navigator.bluetooth) return;
    let last, resume;
    try {
      last = localStorage.getItem(LAST_STICK);
      resume = sessionStorage.getItem(RESUME_STICK);
      sessionStorage.removeItem(RESUME_STICK);
    } catch { /* Browser storage is optional. */ }
    this.lastId = last;
    if (!navigator.bluetooth.getDevices) {
      await this.checkOtherTab();
      this.update();
      return;
    }
    const granted = await navigator.bluetooth.getDevices();
    this.remembered = granted.find(d => d.id === (resume || last)) || null;
    // Older Studio versions didn't record an ID. Offer a single recognizable
    // grant for manual reconnection, without automatically selecting a device.
    if (!this.remembered && !last && !resume) {
      const sticks = granted.filter(d => /^TWICE (LightStick|Candybong)$/i.test(d.name || ""));
      if (sticks.length === 1) this.remembered = sticks[0];
    }
    this.lastId = this.remembered?.id || null;
    await this.checkOtherTab();
    this.update();
    if (this.remembered && this.remembered.id === resume) await this.pair(this.remembered);
  }
  async checkOtherTab() {
    if (this.state !== "Disconnected" || !this.lastId || !navigator.locks?.query) return;
    try {
      const locks = await navigator.locks.query();
      if (this.state === "Disconnected") {
        this.otherTab = locks.held.some(lock => lock.name === "candybong.gatt." + this.lastId);
        this.update();
      }
    } catch { /* The exclusive connection claim still runs when connecting. */ }
  }
  leavePage() {
    try {
      if (this.device?.gatt.connected && this.state === "Connected")
        sessionStorage.setItem(RESUME_STICK, this.device.id);
      else sessionStorage.removeItem(RESUME_STICK);
    } catch { /* The picker remains available without storage. */ }
    this.disconnect();
  }
  async claimDevice(device, attempt) {
    if (!navigator.locks || !device.id) return;
    // Hold an origin-scoped lock for the life of this tab's GATT session.
    await new Promise((resolve, reject) => {
      navigator.locks.request("candybong.gatt." + device.id, {ifAvailable:true}, lock => {
        if (!lock) {
          this.otherTab = true;
          throw new Error("Another Studio tab is using this lightstick. Disconnect it there, then reconnect here.");
        }
        this.otherTab = false;
        if (attempt !== this.attempt) throw new DOMException("Connection ended.", "AbortError");
        return new Promise(release => { this.releaseDevice = release; resolve(); });
      }).catch(reject);
    });
  }
  async openLink(device, session) {
    for (let attempt = 0; ; attempt++) {
      let timer;
      try {
        const link = device.gatt.connect().then(server => {
          if (session !== this.attempt && this.device !== device && server.connected) server.disconnect();
          return server;
        });
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new DOMException("The lightstick did not respond within 20 seconds. Wake it and try again.", "TimeoutError")), CONNECT_TIMEOUT_MS);
        });
        return await Promise.race([link, deadline]);
      } catch (error) {
        if (error.name !== "NetworkError") throw error;
        const pause = CONNECT_RETRY_DELAYS_MS[attempt];
        if (pause === undefined) {
          throw new DOMException(`${error.message} After ${attempt + 1} attempts, the lightstick is still unreachable. Disconnect other apps using it, turn it off and back on, then select Pair lightstick.`, error.name);
        }
        this.record(`Bluetooth link attempt ${attempt + 1} failed. Retrying in ${pause / 1000} s.`);
        await new Promise(resolve => setTimeout(resolve, pause));
        if (session !== this.attempt) throw new DOMException("Pairing ended.", "AbortError");
      } finally {
        clearTimeout(timer);
      }
    }
  }
  async pair(knownDevice = null, recovering = false) {
    if (this.state !== "Disconnected") return;
    if (!window.isSecureContext) throw new Error("Open this controller on localhost or HTTPS to pair.");
    if (!navigator.bluetooth) throw new Error("Web Bluetooth is unavailable here. Open this page in Chrome or Edge on a supported device.");
    clearTimeout(this.reconnectTimer);
    if (!recovering) this.recoveryDevice = null;
    this.expectedDisconnect = false;
    const attempt = ++this.attempt;
    this.setState(knownDevice ? "Reconnecting" : "Pairing");
    let stage = knownDevice ? "Reconnecting to the remembered lightstick" : "Bluetooth device picker";
    try {
      // Infinity revisions may omit the service UUID from advertisements. Verify the service after selection.
      const device = knownDevice || await navigator.bluetooth.requestDevice({acceptAllDevices: true, optionalServices: PERMITTED_SERVICES});
      if (attempt !== this.attempt) return;
      stage = "Checking Studio tabs";
      await this.claimDevice(device, attempt);
      if (attempt !== this.attempt) return;
      this.device = device;
      this.record("Selected " + (device.name || "unnamed device") + ".");
      stage = "Opening the Bluetooth GATT connection";
      this.setState("Connecting");
      const server = await this.openLink(device, attempt);
      if (attempt !== this.attempt) {
        if (this.device !== device && server.connected) server.disconnect();
        return;
      }
      device.addEventListener("gattserverdisconnected", this.disconnectEvent);
      this.record("Bluetooth GATT link opened.");
      this.setState("Discovering services");
      stage = "Finding the Nordic UART service";
      const service = await timedGatt(server.getPrimaryService(NUS), stage);
      stage = "Discovering the UART characteristics";
      const found = await timedGatt(service.getCharacteristics(), stage);
      const command = found.find(c => c.uuid === COMMAND);
      if (!canWrite(command)) throw new Error("The selected device has no writable Infinity command endpoint.");
      this.record("Writable lightstick command endpoint found.");
      try {
        const optional = await timedGatt(server.getPrimaryServices(), "Optional service discovery");
        for (const extra of optional.filter(s => s.uuid !== NUS)) {
          try { found.push(...await timedGatt(extra.getCharacteristics(), "Optional characteristic discovery")); }
          catch (error) { this.record("Optional service: " + error.message); }
        }
      } catch (error) { this.record("Optional service discovery: " + error.message); }
      stage = "Completing the lightstick connection";
      if (attempt !== this.attempt || device !== this.device || !device.gatt.connected) throw new Error("The lightstick disconnected during discovery.");
      this.characteristics = found;
      this.command = command;
      const response = found.find(c => c.uuid === RESPONSE);
      if (response && (response.properties.notify || response.properties.indicate)) {
        try { await timedGatt(this.subscribe(response), "Response subscription"); }
        catch (error) { this.record("Response notifications unavailable: " + error.message); }
      }
      if (attempt !== this.attempt || device !== this.device || !device.gatt.connected) throw new Error("The lightstick disconnected during pairing.");
      this.record(`Connected to ${device.name || "selected lightstick"}.`);
      this.remembered = device;
      this.lastId = device.id;
      try { if (device.id) localStorage.setItem(LAST_STICK, device.id); } catch { /* Memory-only reconnection. */ }
      this.setState("Connected");
      this.recoveryDevice = null;
    } catch (error) {
      if (attempt !== this.attempt) return;
      this.disconnect();
      throw new Error(stage + " — " + error.name + ": " + error.message);
    }
  }
  lostLink(message) {
    const retry = this.state === "Connected" && !this.expectedDisconnect ? this.device : null;
    this.disconnect(message, retry);
    if (retry) {
      const session = this.attempt;
      this.reconnectTimer = setTimeout(() => {
        if (session !== this.attempt) return;
        this.pair(retry, true).catch(error => this.record("Reconnect failed. " + error.message));
      }, RECONNECT_DELAY_MS);
    }
  }
  disconnect(message, recoveryDevice = null) {
    clearTimeout(this.reconnectTimer);
    this.recoveryDevice = recoveryDevice;
    this.attempt++;
    const device = this.device;
    this.device = this.command = null;
    device?.removeEventListener("gattserverdisconnected", this.disconnectEvent);
    for (const [c, listener] of this.listeners) c.removeEventListener("characteristicvaluechanged", listener);
    this.listeners.clear();
    this.characteristics = [];
    if (device?.gatt) device.gatt.disconnect();
    this.releaseDevice?.();
    this.releaseDevice = null;
    if (message) this.record(message);
    this.setState("Disconnected");
  }
  async subscribe(c) {
    if (this.listeners.has(c)) return;
    const listener = e => this.record(`RX · ${endpointName(c)} · ${hex(viewBytes(e.target.value))}`);
    c.addEventListener("characteristicvaluechanged", listener);
    this.listeners.set(c, listener);
    try { await c.startNotifications(); }
    catch (error) {
      c.removeEventListener("characteristicvaluechanged", listener);
      this.listeners.delete(c);
      throw error;
    }
  }
  async toggleNotifications(c) {
    if (!this.listeners.has(c)) return this.subscribe(c);
    await c.stopNotifications();
    const listener = this.listeners.get(c);
    if (listener) c.removeEventListener("characteristicvaluechanged", listener);
    this.listeners.delete(c);
  }
  async write(bytes, c = this.command, {streaming = false, expectDisconnect = false} = {}) {
    const attempt = this.attempt;
    if (!this.device?.gatt.connected) {
      if (this.state === "Connected") this.lostLink("Bluetooth link closed before the write.");
      throw new Error("Pair the lightstick before sending a command.");
    }
    if (!canWrite(c)) throw new Error("The characteristic does not support writes.");
    this.expectedDisconnect = expectDisconnect;
    try {
      const operation = c.properties.write && !(streaming && c.properties.writeWithoutResponse)
        ? c.writeValueWithResponse(bytes) : c.writeValueWithoutResponse(bytes);
      await timedGatt(operation, "Bluetooth write");
    } catch (error) {
      if (attempt === this.attempt && (error.name === "TimeoutError" || error.name === "NetworkError" || !this.device?.gatt.connected))
        this.lostLink("Bluetooth write failed. " + error.message);
      throw error;
    }
    if (attempt !== this.attempt) throw new DOMException("Connection changed during write.", "AbortError");
    this.record(`TX · ${endpointName(c)} · ${hex(bytes)}`);
  }
}
