#import "login.h"

extern int camp_login(int, const void *, size_t, void *, size_t);

int main(void) {
    @autoreleasepool {
        char output[2560] = {0};
        int size = camp_login(0, NULL, 0, output, sizeof(output));
        if (size < 0) return 10;
        NSData *sample = [@"smd_synthetic_camp_login_fixture" dataUsingEncoding:NSUTF8StringEncoding];
#if PROBE_STAGE == 1
        if (size != 0) return 11;
        if (camp_login(1, sample.bytes, sample.length, NULL, 0) != 0) return 12;
#else
        if (size != sample.length || memcmp(output, sample.bytes, sample.length)) return 13;
        if (camp_login(2, NULL, 0, NULL, 0) != 0) return 14;
        if (camp_login(0, NULL, 0, output, sizeof(output)) != 0) return 15;
#endif
        return 0;
    }
}
