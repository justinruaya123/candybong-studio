"""Run the Candy Bong Studio pixel emulator using the stock v1.3 PWM encoder."""
import argparse
import hashlib
from pathlib import Path
import struct
import sys

HERE = Path(__file__).resolve().parent
WORK = HERE.parents[1] / "work"
if (WORK / "led-analysis").is_dir():
    sys.path.insert(0, str(WORK / "led-analysis"))

from keystone import Ks, KS_ARCH_ARM, KS_MODE_THUMB
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_SP

BASE = 0x26000
CALLBACK = 0x40000
RETURN = 0xDEAD0000
STACK = 0x2000B8B8
EVENT, PAYLOAD = 0x20001000, 0x20002000
LED_CONFIG = 0x20002E2C
PWM = LED_CONFIG + 0xA8
SCENE = 0x20002AD8
ANIMATION_TICK = 0x2B184
NUS_NOTIFY = 0x2ED10
STOCK_HASH = "9ac9eddd0b9b134b5dd3da7302b794c976907319b30447d83d7a3786b9ce6e57"
OUTER, INNER, SLOTS = 12, 10, 24
OFF = (0, 0, 0, 0)
WHITE = (0, 0, 0, 100)
VISIBLE = OUTER + INNER
RGB_OPCODE = 0xF2
STUDIO = HERE.parent / "Candy Bong Studio"
EMULATOR_PORT = 8766


def require(condition, message):
    if not condition:
        raise AssertionError(message)


class PixelEmulator:
    def __init__(self, firmware):
        image = firmware.read_bytes()
        if hashlib.sha256(image).hexdigest() != STOCK_HASH:
            raise ValueError("This prototype requires the original Candy Bong Infinity v1.3 application binary.")
        assembly = (HERE / "two_pixels.s").read_text(encoding="utf-8")
        code, _ = Ks(KS_ARCH_ARM, KS_MODE_THUMB).asm(assembly, addr=CALLBACK, as_bytes=True)
        self.cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
        for address, size in [(BASE, 0x20000), (0x20000000, 0x10000), (RETURN, 0x1000)]:
            self.cpu.mem_map(address, size)
        self.cpu.mem_write(BASE, image)
        self.cpu.mem_write(CALLBACK, code)
        self.cpu.reg_write(UC_ARM_REG_SP, STACK)
        # Run the stock scatter loader to initialize RAM, including PWM geometry.
        self.cpu.emu_start(0x26815, 0x2682C, count=1000000)
        require(self.cpu.reg_read(UC_ARM_REG_PC) == 0x2682C, "Startup data initialization failed")
        self.cpu.mem_write(0x20002B28, struct.pack("<I", 247))  # Nordic UART receive capacity
        # Model a powered-on LED peripheral. Keep the stock RGBW encoder intact.
        self.cpu.mem_write(LED_CONFIG + 4, bytes([1]))
        self.reply = None
        self.cpu.mem_write(NUS_NOTIFY, bytes.fromhex("00 20 70 47"))
        self.cpu.hook_add(UC_HOOK_CODE, self.capture_reply, begin=NUS_NOTIFY, end=NUS_NOTIFY)
        for timer_api in (0x2E020, 0x2DFF0):
            self.cpu.mem_write(timer_api, bytes.fromhex("00 20 70 47"))  # return success
        self.stride, *self.channels = struct.unpack("<5H", self.cpu.mem_read(LED_CONFIG + 0x16, 10))
        require((self.stride, self.channels) == (96, [0, 24, 48, 72]), "Unexpected GRBW layout")

    def call(self, address, argument=0):
        self.cpu.reg_write(UC_ARM_REG_SP, STACK)
        self.cpu.reg_write(UC_ARM_REG_LR, RETURN | 1)
        self.cpu.reg_write(UC_ARM_REG_R0, argument)
        self.cpu.emu_start(address | 1, RETURN, count=200000)
        require(self.cpu.reg_read(UC_ARM_REG_PC) == RETURN, "Firmware did not return")
        require(self.cpu.reg_read(UC_ARM_REG_SP) == STACK, "Unbalanced firmware stack")

    def capture_reply(self, cpu, address, size, context):
        length = int.from_bytes(cpu.mem_read(cpu.reg_read(UC_ARM_REG_R2), 2), "little")
        self.reply = bytes(cpu.mem_read(cpu.reg_read(UC_ARM_REG_R1), length))

    def send(self, packet, callback=CALLBACK):
        self.reply = None
        self.cpu.mem_write(PAYLOAD, packet)
        self.cpu.mem_write(EVENT, struct.pack("<B15xIH", 0, PAYLOAD, len(packet)))
        self.call(callback, EVENT)
        return self.reply

    def waveform(self):
        return bytes(self.cpu.mem_read(PWM, SLOTS * self.stride * 2))

    def pixels(self):
        # Every LED bit has three PWM words. The middle word encodes the bit.
        words = struct.unpack(f"<{SLOTS * self.stride}H", self.waveform())
        frame = []
        for slot in range(SLOTS):
            channels = []
            for offset in self.channels:
                value = 0
                for bit in range(8):
                    start = slot * self.stride + offset + bit * 3
                    first, middle, last = words[start:start + 3]
                    require(first == 0 and last == 0x8000 and middle in (0, 0x8000),
                            f"Incomplete PWM encoding at slot {slot}, bit {bit}")
                    value = value * 2 + int(middle == 0)
                channels.append(value)
            frame.append(tuple(channels))
        return frame


def select_pair(emu, outer, inner):
    packet = bytes((0xFF, 0xF1, outer, inner))
    require(emu.send(packet) == bytes((0xff, 0xf1, 1, outer, inner)), "Missing selection reply")
    expected = [OFF] * SLOTS
    expected[outer - 1] = expected[OUTER + inner - 1] = WHITE
    require(emu.pixels() == expected, f"Incorrect output for outer {outer}, mirror {inner}")
    return packet


def paint(emu, slot, rgb):
    emu.send(bytes((0xff, RGB_OPCODE, slot, *rgb)))


def serve(emu, port):
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    from threading import Lock

    lock = Lock()
    select_pair(emu, 1, 1)

    class StudioHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(STUDIO), **kwargs)

        def do_POST(self):
            if self.path != "/emulator/frame":
                return self.send_error(404)
            if self.headers.get("Origin") != f"http://127.0.0.1:{port}":
                return self.send_error(403)
            if self.headers.get("Content-Type") != "application/octet-stream" or self.headers.get("Content-Length") != str(VISIBLE * 3):
                return self.send_error(400)
            rgb = self.rfile.read(VISIBLE * 3)
            if len(rgb) != VISIBLE * 3:
                return self.send_error(400)
            # Each request supplies a complete frame so tabs and retries are independent.
            with lock:
                for slot, color in enumerate(struct.iter_unpack("BBB", rgb)):
                    paint(emu, slot, color)
                emu.call(ANIMATION_TICK)
                pixels = emu.pixels()[:VISIBLE]
            result = bytes(v + w for g, r, b, w in pixels for v in (r, g, b))
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(result)))
            self.end_headers()
            self.wfile.write(result)

    with ThreadingHTTPServer(("127.0.0.1", port), StudioHandler) as server:
        print(f"Pixel emulator: http://127.0.0.1:{port}/#pixels", flush=True)
        server.serve_forever()


def test(emu):
    # Dirty every driver slot, including the two additional slots used by presets.
    emu.cpu.mem_write(PWM, bytes([0xFF]) * len(emu.waveform()))
    before = emu.waveform()
    probe = bytes.fromhex("ff f1")
    require(emu.send(probe, callback=0x35dc0) is None, "Stock firmware unexpectedly acknowledged probe")
    require(emu.send(probe) == bytes((0xff, 0xf1, 0, OUTER, INNER)), "Capability reply mismatch")
    require(emu.waveform() == before, "Probe changed the LEDs")
    # Enter a real stock playback scene so a pending timer tick can challenge the hold.
    emu.send(bytes.fromhex("ff 14 00 05 20"))
    require(emu.cpu.mem_read(SCENE + 0x25, 1)[0] == 1, "Stock animation did not start")
    for outer in range(1, OUTER + 1):
        for inner in range(1, INNER + 1):
            select_pair(emu, outer, inner)
            expected = emu.waveform()
            for _ in range(3):
                emu.call(ANIMATION_TICK)
                require(emu.waveform() == expected, "Stock animation tick changed the selected pixels")
    for malformed in ("ff f1 01 01 ff ff", "ff f1 01", "ff f1 00 01", "ff f1 0d 01",
                      "ff f1 01 00", "ff f1 01 0b", "ff f1 ff ff", "ff f1 01 01 00"):
        require(emu.send(bytes.fromhex(malformed)) is None, "Invalid selection acknowledged")
        require(emu.waveform() == expected, f"Invalid packet changed the frame: {malformed}")
    emu.send(bytes.fromhex("ff 12"))
    emu.call(ANIMATION_TICK)
    require(emu.pixels() == [OFF] * SLOTS, "Stock Lights off did not clear the frame")
    select_pair(emu, 1, 1)
    expected_pixels = emu.pixels()
    for slot in range(VISIBLE):
        rgb = (slot * 10, 180, 70)
        paint(emu, slot, rgb)
        expected_pixels[slot] = (rgb[1], rgb[0], rgb[2], 0)
        emu.call(ANIMATION_TICK)
        require(emu.pixels() == expected_pixels, f"RGB edit changed another slot at {slot}")
    for color, output in [((255, 255, 255), (0, 0, 0, 250)), ((0, 0, 0), OFF)]:
        paint(emu, OUTER, color)
        expected_pixels[OUTER] = output
        require(emu.pixels() == expected_pixels, "Mirror white/off mismatch")
    for packet in (bytes((255, RGB_OPCODE, VISIBLE, 255, 0, 0)), bytes((255, RGB_OPCODE, 0))):
        emu.send(packet)
        require(emu.pixels() == expected_pixels, "Malformed RGB edit changed the frame")
    print("PASS: independent RGB edits on all 22 LEDs, queued ticks, white, off and invalid RGB packets.")
    print("PASS: 120 pairs, 24 decoded GRBW slots per pair, 360 queued ticks, "
          "8 invalid packets, stock animation takeover, Lights off and reselection.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware", type=Path, default=WORK / "infinity-v1.3-led-analysis.bin")
    parser.add_argument("--outer", type=int, choices=range(1, OUTER + 1))
    parser.add_argument("--inner", type=int, choices=range(1, INNER + 1))
    parser.add_argument("--test", action="store_true")
    parser.add_argument("--serve", action="store_true", help="Serve Studio with live emulated pixel output on localhost")
    args = parser.parse_args()
    if (args.outer is None) != (args.inner is None) or (args.outer is None and not (args.test or args.serve)):
        parser.error("Choose both --outer and --inner, --test or --serve.")
    emu = PixelEmulator(args.firmware)
    if args.test:
        test(emu)
    if args.serve:
        serve(emu, EMULATOR_PORT)
    if args.outer is not None:
        packet = select_pair(emu, args.outer, args.inner)
        frame = emu.pixels()
        print("Emulated BLE packet", packet.hex(" ").upper())
        for label, ring in (("Outer ", frame[:OUTER]), ("Mirror", frame[OUTER:OUTER + INNER])):
            print(label, " ".join("ON" if any(pixel) else "--" for pixel in ring))


if __name__ == "__main__":
    main()
