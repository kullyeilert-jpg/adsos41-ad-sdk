// AdsOS 4.1 Unity iOS Native Device Integrity Plugin — MIT License
// Implements the `[DllImport("__Internal")] adsos_ios_collect_mobile_signals_json` symbol
// declared in AdsosDeviceIntegrity.cs so Unity Xcode builds link cleanly without unresolved
// externals while emitting privacy-safe (zero PII / zero IDFA) device integrity telemetry.

#import <Foundation/Foundation.h>
#import <TargetConditionals.h>
#import <mach-o/dyld.h>
#import <sys/stat.h>
#import <string.h>
#import <stdlib.h>

static bool adsos_check_file_exists(const char* path) {
    struct stat st;
    return path != NULL && stat(path, &st) == 0;
}

static bool adsos_detect_jailbreak(void) {
#if TARGET_OS_SIMULATOR
    return false;
#else
    static const char* kPaths[] = {
        "/Applications/Cydia.app",
        "/Library/MobileSubstrate/MobileSubstrate.dylib",
        "/bin/bash",
        "/usr/sbin/sshd",
        "/etc/apt",
        "/private/var/lib/apt/",
        "/var/jb/usr/bin/ssh"
    };
    const size_t count = sizeof(kPaths) / sizeof(kPaths[0]);
    for (size_t i = 0; i < count; i++) {
        if (adsos_check_file_exists(kPaths[i])) {
            return true;
        }
    }
    return false;
#endif
}

static bool adsos_detect_hooks(void) {
    const uint32_t imgCount = _dyld_image_count();
    for (uint32_t i = 0; i < imgCount; i++) {
        const char* name = _dyld_get_image_name(i);
        if (name == NULL) continue;
        if (strcasestr(name, "FridaGadget") != NULL ||
            strcasestr(name, "MobileSubstrate") != NULL ||
            strcasestr(name, "SubstrateLoader") != NULL ||
            strcasestr(name, "libhooker") != NULL ||
            strcasestr(name, "ellekit") != NULL) {
            return true;
        }
    }
    return false;
}

extern "C" {

const char* adsos_ios_collect_mobile_signals_json(void) {
    static char* sCachedJson = NULL;
    static dispatch_queue_t sLockQueue = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        sLockQueue = dispatch_queue_create("io.adsos.unity.ios.integrity", DISPATCH_QUEUE_SERIAL);
    });

    __block const char* outPtr = "{}";
    dispatch_sync(sLockQueue, ^{
        @autoreleasepool {
#if TARGET_OS_SIMULATOR
            const BOOL isSim = YES;
#else
            const BOOL isSim = NO;
#endif
            const BOOL isRooted = adsos_detect_jailbreak();
            const BOOL hookDetected = adsos_detect_hooks();
            NSString* bundleId = [[NSBundle mainBundle] bundleIdentifier] ?: @"";

            NSMutableArray<NSString*>* signals = [NSMutableArray array];
            NSInteger scoreBps = 0;
            if (isSim) {
                [signals addObject:@"ios_simulator_target"];
                scoreBps += 8000;
            }
            if (isRooted) {
                [signals addObject:@"ios_jailbreak_indicator"];
                scoreBps += 1500;
            }
            if (hookDetected) {
                [signals addObject:@"ios_dyld_hook_detected"];
                scoreBps += 1500;
            }
            if (scoreBps > 10000) scoreBps = 10000;

            NSMutableDictionary* payload = [@{
                @"is_emulator": @(isSim),
                @"is_rooted": @(isRooted),
                @"hook_detected": @(hookDetected),
                @"sensor_count": @(isSim ? 0 : 4),
                @"missing_sensors": @(isSim),
                @"is_simulator": @(isSim),
                @"is_virtualized": @(isSim),
                @"emulator_score_bps": @(scoreBps),
                @"gl_renderer_suspicious": @(isSim),
                @"abi_mismatch": @(NO),
                @"sensor_static_noise": @(NO),
                @"thermal_battery_static": @(NO),
                @"app_bundle_id": bundleId,
                @"platform": @"ios"
            } mutableCopy];
            if (signals.count > 0) {
                payload[@"emulator_signals"] = signals;
            }

            NSError* jsonErr = nil;
            NSData* jsonData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&jsonErr];
            if (jsonData != nil && jsonErr == nil) {
                NSString* jsonStr = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
                const char* utf8 = [jsonStr UTF8String];
                if (utf8 != NULL) {
                    if (sCachedJson != NULL) {
                        free(sCachedJson);
                    }
                    sCachedJson = strdup(utf8);
                    outPtr = sCachedJson != NULL ? sCachedJson : "{}";
                }
            }
        }
    });
    return outPtr;
}

}
