# Candy Bong Studio

Control a TWICE Candy Bong Infinity over Bluetooth from Chrome or Edge. Studio runs locally and uses the stick’s stock firmware for colors, brightness, built-in effects, and custom color sequences. Music Sync listens to a selected Windows playback output and maps the music to a color and brightness gradient.

## BLE credits

The original BLE groundwork is by **maximus64**. Their reverse engineering identified the Infinity’s Nordic UART service and documented the command packets for lighting, animations, brightness, and echo. Those findings are the basis of Studio’s Bluetooth controls. [Original BLE command reference](https://github.com/maximus64/candybong#ble-command-handler) · [Original Android proof of concept](https://github.com/maximus64/candybong/tree/main/android/CandybongInfinity)

## Run on Windows

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) once. From the repository root, start Studio with one command.

```powershell
uv run studio.py
```

On the first run, uv sets up Python 3.12 and installs the locked dependencies. Later runs reuse the environment.

1. Open [Studio on localhost](http://127.0.0.1:8765/) in Chrome or Edge.
2. Turn on the lightstick, click **Pair lightstick**, and select **TWICE LightStick** or **TWICE Candybong**.
3. For audio-reactive lighting, open **Music Sync**, select the speaker or headset playing your music, and click **Start Music Sync**. Enable **Prioritize beats over fades** to skip intermediate updates when Bluetooth is busy.

Keep the launcher running while using Studio. It serves the controller on port 8765 and supervises the local audio worker on port 8767.
