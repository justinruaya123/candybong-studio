"""Serve Candy Bong Studio and analyze a selected Windows playback output locally."""
import hashlib
import json
import math
import queue
import subprocess
import sys
import threading
import time
from collections import deque
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
if sys.platform == "win32":
    import pyaudiowpatch as pa


PORT = 8775 if sys.platform == "darwin" else 8767
STUDIO = Path(__file__).resolve().parent
ORIGINS = {f"http://{host}:{port}" for host in ("127.0.0.1", "localhost") for port in ((8774, PORT) if sys.platform == "darwin" else (8765, PORT))}
# Random color blink at speed zero takes seven 82-tick RTC periods per color.
FRAME_PERIOD = 7 * 82 / 32768
MIN_PULSE_INTERVAL = 0.36
TONE_LOW_HZ, TONE_HIGH_HZ = 100, 2400
TONE_RESPONSE_SECONDS = 0.045
TONE_GATE_DB = -60
ANALYSIS_OVERLAP = 2
ENERGY_ATTACK, ENERGY_RELEASE = 0.022, 0.20
COLOR_ATTACK, COLOR_RELEASE = 0.10, 0.24
STICK_NAMES = ("TWICE LightStick", "TWICE Candybong")


@contextmanager
def fast_link(name):
    fields = {}
    if name not in STICK_NAMES:
        yield fields
        return
    try:
        child = subprocess.Popen([sys.executable, "-B", str(STUDIO / "bluetooth_link.py"), name],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except OSError:
        yield fields
        return

    def read_interval():
        try:
            with child.stdout:
                for line in child.stdout:
                    fields["bleIntervalMs"] = float(line)
        finally:
            fields.clear()

    reader = threading.Thread(target=read_interval, daemon=True)
    reader.start()
    try:
        yield fields
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
        reader.join()


class ConcertEnvelope:
    """Track attacks, loudness and the dominant pitch of each audio block."""

    def __init__(self, rate, frames, hop=None):
        self.hop_seconds = (hop or frames) / rate
        self.previous_samples = None
        self.window = np.hanning(frames)
        hz = np.fft.rfftfreq(frames, 1 / rate)
        self.band = (hz >= 40) & (hz <= 4000)
        self.weights = np.where(hz[self.band] < 220, 3.0, 1.0)
        self.tone_positions = np.log2(hz[self.band] / TONE_LOW_HZ) / np.log2(TONE_HIGH_HZ / TONE_LOW_HZ)
        self.tone = 0.5
        self.previous = np.zeros(self.band.sum())
        self.history = deque(maxlen=max(8, round(1 / self.hop_seconds)))
        self.last_hit = -math.inf
        self.last_time = None
        self.color = self.pulse = self.energy = 0.0

    def update(self, samples, now):
        dt = self.hop_seconds if self.last_time is None else max(0, now - self.last_time)
        self.last_time = now
        if samples is None:
            rms = flux = 0.0
            self.previous.fill(0)
            self.previous_samples = None
        else:
            rms = float(np.sqrt(np.mean(samples * samples)))
            # Respond to this half-window's level while keeping full bass resolution for the FFT.
            if len(samples) != len(self.window):
                previous = self.previous_samples if self.previous_samples is not None else np.zeros_like(samples)
                self.previous_samples = samples
                samples = np.concatenate((previous, samples))
            # Average channel magnitudes so out-of-phase stereo still registers.
            spectrum = np.abs(np.fft.rfft(samples * self.window[:, None], axis=0)).mean(axis=1)
            magnitudes = spectrum[self.band]
            if rms > 10 ** (TONE_GATE_DB / 20):
                peak = int(np.argmax(magnitudes))
                if magnitudes[peak] > 0:
                    tone = np.clip(self.tone_positions[peak], 0, 1)
                    self.tone += (tone - self.tone) * (1 - math.exp(-dt / TONE_RESPONSE_SECONDS))
            spectrum = np.log1p(magnitudes)
            flux = float(np.average(np.maximum(0, spectrum - self.previous), weights=self.weights))
            self.previous = spectrum
        db = 20 * math.log10(max(rms, 1e-7))
        level = float(np.clip((db + 60) / 48, 0, 1))
        floor = float(np.median(self.history)) if self.history else 0
        hit = level > 0.12 and flux > max(0.014, floor * 2.2) and now - self.last_hit >= MIN_PULSE_INTERVAL
        self.history.append(flux)
        self.pulse *= math.exp(-dt / 0.24)
        if hit:
            self.last_hit = now
            self.pulse = 1.0
        self.energy += (level - self.energy) * -math.expm1(-dt / (ENERGY_ATTACK if level > self.energy else ENERGY_RELEASE))
        self.color += (level - self.color) * -math.expm1(-dt / (COLOR_ATTACK if level > self.color else COLOR_RELEASE))
        return {"position": round(self.color, 3), "level": round(min(1, self.energy * 0.65 + self.pulse * 0.35), 3),
                "energy": round(self.energy, 3), "tone": round(float(self.tone), 3), "beat": hit}


def outputs(audio):
    try:
        default = audio.get_default_wasapi_loopback()["index"]
    except (OSError, LookupError):
        default = None
    devices = {}
    for d in audio.get_loopback_device_info_generator():
        name = d["name"].removesuffix(" [Loopback]")
        key = hashlib.sha256(f"{name}|{d['index']}".encode()).hexdigest()[:20]
        devices[key] = (d, {"id": key, "name": name, "default": d["index"] == default})
    return devices


class StudioHandler(SimpleHTTPRequestHandler):
    capture_lock = threading.Lock()
    disable_nagle_algorithm = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STUDIO), **kwargs)

    def allowed(self):
        return (self.headers.get("Host") in {f"localhost:{PORT}", f"127.0.0.1:{PORT}"} and
                self.headers.get("Origin") in ORIGINS)

    def end_headers(self):
        if self.path.startswith("/music/"):
            self.send_header("Cache-Control", "no-store")
            if self.allowed():
                self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
                self.send_header("Vary", "Origin")
        super().end_headers()

    def do_OPTIONS(self):
        if not self.allowed() or not self.path.startswith("/music/"):
            return self.send_error(403)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_POST(self):
        if self.path not in ("/music/outputs", "/music/stream"):
            return self.send_error(404)
        if not self.allowed() or self.headers.get_content_type() != "application/json":
            return self.send_error(403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 256:
                raise ValueError()
            request = json.loads(self.rfile.read(size))
            if not isinstance(request, dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            return self.send_error(400)
        # Keep PortAudio initialization and termination in one owner at a time.
        if not self.capture_lock.acquire(blocking=False):
            return self.send_error(409, "Music Sync is already using an audio output")
        try:
            if sys.platform == "darwin":
                if self.path == "/music/outputs":
                    body = b'[{"id":"mac-playback","name":"Mac playback audio","default":true}]'
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                elif request.get("id") == "mac-playback":
                    from macos.capture import stream_playback
                    stream_playback(self, ConcertEnvelope)
                else:
                    self.send_error(404, "Unknown Mac audio source")
                return
            with pa.PyAudio() as audio:
                devices = outputs(audio)
                if self.path == "/music/outputs":
                    body = json.dumps([info for _, info in devices.values()]).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    device = devices.get(str(request.get("id")))
                    if device is None:
                        return self.send_error(404, "Audio output is no longer available")
                    with fast_link(request.get("stickName")) as link:
                        self.stream_audio(audio, device[0], link)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except OSError:
            if not getattr(self, "stream_started", False):
                self.send_error(503, "Windows could not open the selected audio output")
        finally:
            self.capture_lock.release()

    def stream_audio(self, audio, device, link=None):
        rate, channels = int(device["defaultSampleRate"]), int(device["maxInputChannels"])
        frames = 2 ** round(math.log2(rate * 0.022))
        hop = frames // ANALYSIS_OVERLAP
        chunks = queue.Queue(maxsize=2)
        envelope = ConcertEnvelope(rate, frames, hop)

        def capture(data, count, timing, status):
            chunk = (time.monotonic(), data)
            try:
                chunks.put_nowait(chunk)
            except queue.Full:
                try:
                    chunks.get_nowait()
                except queue.Empty:
                    pass
                chunks.put_nowait(chunk)
            return None, pa.paContinue

        with audio.open(format=pa.paFloat32, channels=channels, rate=rate, input=True,
                        input_device_index=device["index"], frames_per_buffer=hop, stream_callback=capture) as stream:
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.end_headers()
            self.stream_started = True
            next_frame = 0
            while stream.is_active():
                try:
                    now, data = chunks.get(timeout=max(FRAME_PERIOD, 3 * hop / rate))
                    samples = np.frombuffer(data, dtype=np.float32).reshape(-1, channels)
                    if len(samples) != hop:
                        continue
                except queue.Empty:
                    now, samples = time.monotonic(), None
                state = envelope.update(samples, now)
                if state["beat"] or now >= next_frame:
                    if samples is not None:
                        state["capturedMs"] = round((time.time() - (time.monotonic() - now)) * 1000)
                    if link:
                        state.update(link)
                    self.wfile.write(json.dumps(state).encode() + b"\n")
                    self.wfile.flush()
                    if now >= next_frame:
                        next_frame = max(next_frame + FRAME_PERIOD, now + 0.001)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", PORT), StudioHandler) as server:
        print(f"Candy Bong Studio: http://127.0.0.1:{PORT}/", flush=True)
        server.serve_forever()
