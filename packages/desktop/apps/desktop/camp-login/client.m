#import "login.h"

int camp_login(int operation, const void *input, size_t length, void *output, size_t capacity) {
    @autoreleasepool {
        if (@available(macOS 13.0, *)) {
            NSString *requirement = peerRequirement(LOGIN_ID);
            if (!requirement) return -1;
            NSXPCConnection *connection = [[NSXPCConnection alloc] initWithServiceName:LOGIN_ID];
            connection.remoteObjectInterface = [NSXPCInterface interfaceWithProtocol:@protocol(CampLogin)];
            [connection setCodeSigningRequirement:requirement];
            [connection resume];
            dispatch_semaphore_t done = dispatch_semaphore_create(0);
            __block int status = -1;
            __block NSData *response = nil;
            id<CampLogin> proxy = [connection remoteObjectProxyWithErrorHandler:^(NSError *error) {
                dispatch_semaphore_signal(done);
            }];
            [proxy perform:operation value:[NSData dataWithBytes:input length:length] reply:^(int result, NSData *data) {
                status = result;
                response = data;
                dispatch_semaphore_signal(done);
            }];
            long timedOut = dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC));
            [connection invalidate];
#ifdef CAMP_LOGIN_TEST
            if (timedOut || status != 0) fprintf(stderr, "Probe operation %d: status %d, timeout %ld\n", operation, status, timedOut);
#endif
            if (timedOut || status != 0 || response.length > capacity) return -1;
            if (response.length) [response getBytes:output length:response.length];
            return (int)response.length;
        }
        return -1;
    }
}
