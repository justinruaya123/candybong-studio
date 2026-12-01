"""Play a short synthetic kick track into the test virtual cable only."""
import numpy as np
import pyaudiowpatch as pa

with pa.PyAudio() as audio:
    wasapi = audio.get_host_api_info_by_type(pa.paWASAPI)["index"]
    output, = [d for d in audio.get_device_info_generator()
               if d["hostApi"] == wasapi and d["name"] == "CABLE In 16ch (VB-Audio Virtual Cable)" and d["maxOutputChannels"]]
    rate = int(output["defaultSampleRate"])
    t = np.arange(rate * 4) / rate
    phase = t % 0.5
    track = 0.48 * np.exp(-phase * 16) * np.sin(2 * np.pi * 86 * t)
    with audio.open(rate=rate, channels=2, output_device_index=output["index"], output=True, format=pa.paFloat32) as stream:
        stream.write(np.repeat(track.astype("float32")[:, None], 2, axis=1).tobytes())
