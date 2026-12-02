"""Build the Core Audio helper and feed Mac playback to Studio's existing analyser."""
import json
import os
import select
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

SOURCE = Path(__file__).resolve().parent
HELPER = Path(sys.prefix) / "bin" / "candybong-playback"


def build_helper():
    source, info = SOURCE / "playback.m", SOURCE / "Info.plist"
    if HELPER.exists() and HELPER.stat().st_mtime >= max(p.stat().st_mtime for p in (source, info)):
        return
    with tempfile.TemporaryDirectory(dir=HELPER.parent) as folder:
        binary = Path(folder) / HELPER.name
        subprocess.run(["xcrun", "clang", "-fobjc-arc", "-mmacosx-version-min=14.2",
                        str(source), "-framework", "CoreAudio", "-framework", "Foundation",
                        "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist",
                        "-Xlinker", str(info), "-o", str(binary)], check=True)
        binary.replace(HELPER)


def stream_playback(handler, envelope_type):
    with subprocess.Popen([HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, bufsize=0) as child:
        try:
            # The user may still be deciding on the first system-audio permission prompt.
            ready, _, _ = select.select([child.stderr, handler.connection], [], [], 120)
            if handler.connection in ready:
                return
            rate = child.stderr.readline().strip() if child.stderr in ready else b""
            if not rate.isdigit():
                handler.send_error(503, "Mac playback is unavailable. Check System Audio Recording Only permission.")
                return
            rate = int(rate)
            frames = 2 ** round(float(np.log2(rate * 0.022)))
            hop = frames // 2
            envelope = envelope_type(rate, frames, hop)
            handler.send_response(200)
            handler.send_header("Content-Type", "application/x-ndjson")
            handler.end_headers()
            handler.stream_started = True
            pending = bytearray()
            while True:
                ready, _, _ = select.select([child.stdout, handler.connection], [], [], 0.25)
                if handler.connection in ready:
                    break
                samples = None
                if child.stdout in ready:
                    block = os.read(child.stdout.fileno(), hop * 4 - len(pending))
                    if not block:
                        break
                    pending.extend(block)
                    if len(pending) < hop * 4:
                        continue
                    samples = np.frombuffer(bytes(pending), dtype=np.float32).reshape(-1, 1)
                    pending.clear()
                frame = envelope.update(samples, time.monotonic())
                frame["capturedMs"] = round(time.time() * 1000)
                handler.wfile.write(json.dumps(frame).encode() + b"\n")
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.kill()
