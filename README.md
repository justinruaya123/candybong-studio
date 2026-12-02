# Candy Bong Studio

Control a TWICE Candy Bong Infinity running stock firmware. Change colors and brightness, play effects and sequences, or use Music Sync to drive the lightstick from a TWICE color gradient.

**[Open Candy Bong Studio](https://justinruaya123.github.io/candybong-studio/)**. The hosted app loads its Bluetooth controls and audio analysis automatically. Audio is processed on your device.

![Candy Bong Studio showing the lightstick preview, color presets, and brightness controls](docs/studio.png)

## Use the hosted app

1. Open Studio in a Web Bluetooth browser such as Chrome on macOS or Windows. Turn on the stick and click **Pair lightstick**. The hosted site asks for its own pairing permission.
2. In **Music Sync**, choose **Share tab or system audio…**, then start sync. Select your music tab and enable audio in the browser’s sharing picker. Some browsers also offer system playback. For a specific speaker or headset, use the local Windows launcher.
3. To launch Studio in its own window, use the browser’s **Install app** action where available.

The main branch contains the local launcher. GitHub Pages serves the standalone browser version from the gh branch. Browsers without Web Bluetooth can still preview Music Sync. [Browser branch](https://github.com/justinruaya123/candybong-studio/tree/gh) · [Browser audio sharing](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)

## BLE credits

The original BLE groundwork is by **maximus64**. Their reverse engineering identified the Infinity’s Nordic UART service and documented the command packets for lighting, animations, brightness, and echo. Those findings are the basis of Studio’s Bluetooth controls. [Original BLE command reference](https://github.com/maximus64/candybong#ble-command-handler) · [Original Android proof of concept](https://github.com/maximus64/candybong/tree/main/android/CandybongInfinity)

## Run locally on macOS, Windows, or Linux

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) once. From the repository root, start Studio with one command.

```powershell
uv run studio.py
```

On the first run, uv sets up Python 3.12 and installs the locked dependencies. Later runs reuse the environment.

1. On macOS 14.2 or newer, open [Mac Music Sync](http://127.0.0.1:8774/#music). The launcher builds its Core Audio helper with the Xcode Command Line Tools. Select **Mac playback audio** and click **Preview Music Sync** or **Start Music Sync**. Allow system audio recording when macOS asks.
2. On Windows or Linux, open [Studio on localhost](http://127.0.0.1:8765/) in Chrome or Edge.
3. Turn on the lightstick, click **Pair lightstick**, and select **TWICE LightStick** or **TWICE Candybong**.
4. On Windows, open **Music Sync** and select your speaker or headset under **Audio output**. Studio captures playback from that device. On Linux, choose shared playback if your browser offers it.

Keep the launcher running while using Studio. On macOS the controller uses port 8774 and the playback worker uses 8775. On Windows and Linux the controller uses 8765, with a Windows playback worker on 8767.
