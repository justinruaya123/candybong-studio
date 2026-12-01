"""Hold the optional Windows BLE connection preference for one Music Sync stream."""
import asyncio
import os
import sys
import threading


INTERVAL_UNIT_MS = 1.25
LOOKUP_SECONDS = 3


async def hold_link(name, stopped):
    from winrt.windows.devices.bluetooth import (
        BluetoothConnectionStatus, BluetoothLEDevice, BluetoothLEPreferredConnectionParameters,
    )
    from winrt.windows.devices.enumeration import DeviceInformation

    selector = BluetoothLEDevice.get_device_selector_from_connection_status(BluetoothConnectionStatus.CONNECTED)
    devices = await asyncio.wait_for(DeviceInformation.find_all_async_aqs_filter(selector), LOOKUP_SECONDS)
    matches = [d for d in devices if d.name == name]
    if len(matches) != 1 or stopped.is_set():
        return
    device = await asyncio.wait_for(BluetoothLEDevice.from_id_async(matches[0].id), LOOKUP_SECONDS)
    if device is None:
        return
    with device, device.request_preferred_connection_parameters(BluetoothLEPreferredConnectionParameters.throughput_optimized):
        while not stopped.is_set() and device.connection_status == BluetoothConnectionStatus.CONNECTED:
            print(device.get_connection_parameters().connection_interval * INTERVAL_UNIT_MS, flush=True)
            await asyncio.sleep(0.5)


if __name__ == "__main__":
    stopped = threading.Event()

    def watch_owner():
        os.read(sys.stdin.fileno(), 1)
        stopped.set()

    threading.Thread(target=watch_owner, daemon=True).start()
    try:
        asyncio.run(hold_link(sys.argv[1], stopped))
    except (ImportError, OSError, RuntimeError, AttributeError, TimeoutError):
        pass  # The browser continues with the connection's default interval.
