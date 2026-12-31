#import <Foundation/Foundation.h>
#import <Security/Security.h>

#ifdef CAMP_LOGIN_TEST
#define CAMP_ID @"com.makesmores.openwork.dev.login-test"
#else
#define CAMP_ID @"com.makesmores.openwork.dev"
#endif
#define LOGIN_ID CAMP_ID @".login"

@protocol CampLogin
- (void)perform:(NSInteger)operation value:(NSData *)value reply:(void (^)(int, NSData *))reply;
@end

static NSString *peerRequirement(NSString *identifier) {
    SecCodeRef code = NULL;
    CFDictionaryRef info = NULL;
    if (SecCodeCopySelf(kSecCSDefaultFlags, &code) != errSecSuccess) return nil;
    OSStatus result = SecCodeCopySigningInformation(code, kSecCSSigningInformation, &info);
    CFRelease(code);
    if (result != errSecSuccess) return nil;
    NSString *team = CFBridgingRelease(info)[(__bridge NSString *)kSecCodeInfoTeamIdentifier];
    if (team.length != 10 || [team rangeOfCharacterFromSet:
            [[NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"] invertedSet]].location != NSNotFound) return nil;
    return [NSString stringWithFormat:@"anchor apple generic and identifier \"%@\" and certificate leaf[subject.OU] = \"%@\"", identifier, team];
}
