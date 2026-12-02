// Stream mono Float32 playback to the local analyser. Closing stdin releases the tap.
#import <CoreAudio/CoreAudio.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <Foundation/Foundation.h>
#include <unistd.h>
#include <fcntl.h>

int main(void) {
    @autoreleasepool {
        CATapDescription *description = [[CATapDescription alloc] initMonoGlobalTapButExcludeProcesses:@[]];
        description.name = @"Candy Bong Studio";
        description.privateTap = YES;
        AudioObjectID tap = kAudioObjectUnknown, device = kAudioObjectUnknown;
        AudioDeviceIOProcID proc = NULL;
        OSStatus status = AudioHardwareCreateProcessTap(description, &tap);
        if (status != noErr) return 1;

        AudioObjectPropertyAddress address = {kAudioTapPropertyFormat, kAudioObjectPropertyScopeGlobal, 0};
        AudioStreamBasicDescription format = {};
        UInt32 size = sizeof(format);
        status = AudioObjectGetPropertyData(tap, &address, 0, NULL, &size, &format);
        if (status == noErr && (format.mFormatID != kAudioFormatLinearPCM ||
            !(format.mFormatFlags & kAudioFormatFlagIsFloat) || format.mBitsPerChannel != 32 ||
            format.mChannelsPerFrame != 1 || format.mSampleRate <= 0)) status = kAudioHardwareUnsupportedOperationError;
        NSDictionary *aggregate = @{
            @kAudioAggregateDeviceNameKey: @"Candy Bong Studio Playback",
            @kAudioAggregateDeviceUIDKey: NSUUID.UUID.UUIDString,
            @kAudioAggregateDeviceIsPrivateKey: @YES,
            @kAudioAggregateDeviceTapAutoStartKey: @YES,
            @kAudioAggregateDeviceTapListKey: @[@{@kAudioSubTapUIDKey: description.UUID.UUIDString}]
        };
        if (status == noErr) status = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)aggregate, &device);
        if (status == noErr) status = AudioDeviceCreateIOProcIDWithBlock(&proc, device, NULL,
            ^(const AudioTimeStamp *now, const AudioBufferList *input, const AudioTimeStamp *inTime,
              AudioBufferList *output, const AudioTimeStamp *outTime) {
                if (!input || !input->mNumberBuffers) return;
                AudioBuffer buffer = input->mBuffers[0];
                if (buffer.mData && buffer.mDataByteSize) write(STDOUT_FILENO, buffer.mData, buffer.mDataByteSize);
            });
        if (status == noErr) {
            // A slow analyser may drop samples but must never block the audio callback.
            fcntl(STDOUT_FILENO, F_SETFL, fcntl(STDOUT_FILENO, F_GETFL) | O_NONBLOCK);
            status = AudioDeviceStart(device, proc);
        }
        if (status == noErr) {
            fprintf(stderr, "%.0f\n", format.mSampleRate);
            char byte;
            (void)read(STDIN_FILENO, &byte, 1);
            AudioDeviceStop(device, proc);
        }
        if (proc) AudioDeviceDestroyIOProcID(device, proc);
        if (device) AudioHardwareDestroyAggregateDevice(device);
        AudioHardwareDestroyProcessTap(tap);
        return status == noErr ? 0 : 1;
    }
}
