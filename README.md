# Candy Bong Studio

Control a TWICE Candy Bong Infinity running stock firmware. Change colors and brightness, play effects and sequences, or use Music Sync to drive the lightstick from a TWICE color gradient.

**[Open Candy Bong Studio](https://justinruaya123.github.io/candybong-studio/)**. The hosted app loads its Bluetooth controls and audio analysis automatically. Audio is processed on your device.

![Candy Bong Studio showing the lightstick preview, color presets, and brightness controls](docs/studio.png)

## Use the hosted app

1. Open Studio in a Web Bluetooth browser such as Chrome on macOS or Windows. Turn on the stick and click **Pair lightstick**. The hosted site asks for its own pairing permission.
2. Open **Music Sync**, click **Show audio inputs**, and allow microphone access to list your microphones and virtual audio inputs. Choose a device under **Audio source**, then click **Start Music Sync**. For music playing in a browser tab, choose **Share tab or system audio…** and enable **Share tab audio** in the sharing picker. To capture a specific speaker or headset output, use the local Windows launcher.
3. To launch Studio in its own window, use the browser’s **Install app** action where available.

The app offers audio sources based on browser capabilities. Browsers without Web Bluetooth can still preview Music Sync. [Web Bluetooth platform support](https://developer.chrome.com/docs/capabilities/bluetooth) · [Browser audio sharing](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)

## BLE credits

The original BLE groundwork is by **maximus64**. Their reverse engineering identified the Infinity’s Nordic UART service and documented the command packets for lighting, animations, brightness, and echo. Those findings are the basis of Studio’s Bluetooth controls. [Original BLE command reference](https://github.com/maximus64/candybong#ble-command-handler) · [Original Android proof of concept](https://github.com/maximus64/candybong/tree/main/android/CandybongInfinity)

## Run locally on macOS, Windows, or Linux

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) once. From the repository root, start Studio with one command.

```powershell
uv run studio.py
```

On the first run, uv sets up Python 3.12 and installs the locked dependencies. Later runs reuse the environment.

1. Open [Studio on localhost](http://127.0.0.1:8765/) in Chrome or Edge.
2. Turn on the lightstick, click **Pair lightstick**, and select **TWICE LightStick** or **TWICE Candybong**.
3. For audio-reactive lighting, open **Music Sync** and select a source. The Windows launcher also lists individual playback devices, including speakers and headsets. Enable **Prioritize beats over fades** to skip intermediate updates when Bluetooth is busy.

Keep the launcher running while using Studio. It serves the controller on port 8765. On Windows it also starts and supervises the audio worker on port 8767.
