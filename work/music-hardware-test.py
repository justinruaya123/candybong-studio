"""Forward the browser test's stock RGB/off packets to one already connected test stick."""
import asyncio
import sys
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path("work/ble-diagnostics").resolve()))
from winrt.windows.devices.bluetooth import BluetoothLEDevice, BluetoothConnectionStatus, BluetoothCacheMode
from winrt.windows.devices.enumeration import DeviceInformation
from winrt.windows.devices.bluetooth.genericattributeprofile import GattSharingMode, GattCommunicationStatus, GattWriteOption
from winrt.windows.storage.streams import DataWriter


async def main():
    devices = await DeviceInformation.find_all_async_aqs_filter(
        BluetoothLEDevice.get_device_selector_from_connection_status(BluetoothConnectionStatus.CONNECTED))
    target, = [d for d in devices if d.name in ("TWICE LightStick", "TWICE Candybong")]
    with await BluetoothLEDevice.from_id_async(target.id) as device:
        services = await device.get_gatt_services_for_uuid_async(UUID("6e400001-b5a3-f393-e0a9-e50e24dcca9e"))
        with services.services[0] as service:
            await service.open_async(GattSharingMode.SHARED_READ_AND_WRITE)
            result = await service.get_characteristics_async(BluetoothCacheMode.CACHED)
            command, = [c for c in result.characteristics if str(c.uuid) == "6e400002-b5a3-f393-e0a9-e50e24dcca9e"]
            print("ready", flush=True)
            for line in sys.stdin:
                streaming = line.startswith("stream ")
                packet = bytes.fromhex(line.removeprefix("stream "))
                assert packet == b"\xff\x12" or (len(packet) == 8 and packet[:3] == b"\xff\xe6\x00" and
                                                  packet[6] <= 10 and packet[7] == 0)
                with DataWriter() as writer:
                    writer.write_bytes(packet)
                    mode = GattWriteOption.WRITE_WITHOUT_RESPONSE if streaming else GattWriteOption.WRITE_WITH_RESPONSE
                    reply = await command.write_value_with_result_async(writer.detach_buffer(), mode)
                assert reply.status == GattCommunicationStatus.SUCCESS, reply.status
                print("ok", flush=True)


asyncio.run(main())
