# Candy Bong Studio

Control a TWICE Candy Bong Infinity over Bluetooth from Chrome or Edge. Studio runs locally and uses the stick’s stock firmware for colors, brightness, built-in effects, and custom color sequences. Music Sync listens to a selected Windows playback output and maps the music to a color and brightness gradient.

## BLE credits

The original BLE groundwork is by **maximus64**. Their reverse engineering identified the Infinity’s Nordic UART service and documented the command packets for lighting, animations, brightness, and echo. Those findings are the basis of Studio’s Bluetooth controls. [Original BLE command reference](https://github.com/maximus64/candybong#ble-command-handler) · [Original Android proof of concept](https://github.com/maximus64/candybong/tree/main/android/CandybongInfinity)

## Run on Windows

With Python 3.12 installed, run these commands in PowerShell from the repository root:

```powershell
py -3.12 -m venv work/music-runtime
& .\work\music-runtime\Scripts\python.exe -m pip install -r ".\outputs\Candy Bong Studio\requirements-music.txt"
& ".\outputs\Candy Bong Studio\Start Studio.cmd"
```

1. Open [Studio on localhost](http://127.0.0.1:8765/) in Chrome or Edge.
2. Turn on the lightstick, click **Pair lightstick**, and select **TWICE LightStick** or **TWICE Candybong**.
3. For audio-reactive lighting, open **Music Sync**, select the speaker or headset playing your music, and click **Start Music Sync**. Enable **Prioritize beats over fades** to skip intermediate updates when Bluetooth is busy.

Keep the launcher running while using Studio. It serves the controller on port 8765 and supervises the local audio worker on port 8767.

## Pixel emulator

Independent control of the 12 outer LEDs and 10 mirror LEDs is available in the emulator. The stock v1.3 Bluetooth controls operate on the whole stick or use built-in effects.

To run the optional emulator, install `unicorn` and `keystone-engine` in the Python environment and supply the extracted stock v1.3 application binary. The emulator verifies the image hash and runs the prototype in memory. [Upstream firmware archive](https://github.com/maximus64/candybong/tree/main/firmware/twice)

```powershell
& .\work\music-runtime\Scripts\python.exe -m pip install unicorn keystone-engine
& .\work\music-runtime\Scripts\python.exe ".\outputs\Candy Bong Pixel Prototype\pixel_emulator.py" --firmware "path\to\application.bin" --test --serve
```

Open the [local emulator](http://127.0.0.1:8766/) and choose **Pixels** to edit the rings.
