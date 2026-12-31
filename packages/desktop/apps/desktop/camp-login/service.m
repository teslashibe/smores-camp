#import "login.h"

@interface Login : NSObject <NSXPCListenerDelegate, CampLogin>
@end

@implementation Login
- (BOOL)listener:(NSXPCListener *)listener shouldAcceptNewConnection:(NSXPCConnection *)connection {
    NSString *requirement = peerRequirement(CAMP_ID);
    if (!requirement) return NO;
    [connection setCodeSigningRequirement:requirement];
    connection.exportedInterface = [NSXPCInterface interfaceWithProtocol:@protocol(CampLogin)];
    connection.exportedObject = self;
    [connection resume];
    return YES;
}

- (void)perform:(NSInteger)operation value:(NSData *)value reply:(void (^)(int, NSData *))reply {
    @synchronized (self) {
        NSMutableDictionary *query = [@{
            (__bridge id)kSecUseDataProtectionKeychain: @NO,
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: LOGIN_ID,
            (__bridge id)kSecAttrAccount: @"smore.session"
        } mutableCopy];
        OSStatus status = errSecParam;
        NSData *data = nil;
        if (operation == 0) {
            query[(__bridge id)kSecReturnData] = @YES;
            CFTypeRef item = NULL;
            status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &item);
            data = CFBridgingRelease(item);
            if (status == errSecItemNotFound) status = errSecSuccess;
        } else if (operation == 1 && value.length > 4 && value.length <= 2560 && !memcmp(value.bytes, "smd_", 4)) {
            NSDictionary *change = @{(__bridge id)kSecValueData: value};
            NSMutableDictionary *entry = [query mutableCopy];
            [entry addEntriesFromDictionary:change];
            status = SecItemAdd((__bridge CFDictionaryRef)entry, NULL);
            if (status == errSecDuplicateItem) {
                status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)change);
            }
        } else if (operation == 2) {
            status = SecItemDelete((__bridge CFDictionaryRef)query);
            if (status == errSecItemNotFound) status = errSecSuccess;
        }
        reply(status, data);
    }
}
@end

int main(void) {
    @autoreleasepool {
        if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess) return 1;
        Login *login = [Login new];
        NSXPCListener *listener = NSXPCListener.serviceListener;
        listener.delegate = login;
        [listener resume];
    }
    return 0;
}
