import AppKit

// Receive one message over a private pipe, never in argv or a log.
// Closing the window, timing out, or pressing Return always cancels.
struct Mail: Decodable {
    let from, to, subject, body: String
}
guard let mail = try? JSONDecoder().decode(Mail.self, from: FileHandle.standardInput.readDataToEndOfFile()) else { exit(1) }

final class Review: NSObject, NSWindowDelegate, NSApplicationDelegate {
    @objc func cancel() { exit(1) }
    @objc func approve() { exit(0) }
    func windowWillClose(_ notification: Notification) { cancel() }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        cancel()
        return .terminateCancel
    }
}

let app = NSApplication.shared
let review = Review()
app.delegate = review
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 580, height: 440),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
window.delegate = review
window.title = "Camp Mail Review"
let title = NSTextField(labelWithString: "Send this email from Camp?")
title.frame = NSRect(x: 24, y: 386, width: 532, height: 31)
title.font = .systemFont(ofSize: 21, weight: .semibold)
let scroll = NSScrollView(frame: NSRect(x: 24, y: 76, width: 532, height: 298))
scroll.hasVerticalScroller = true
scroll.borderType = .bezelBorder
let text = NSTextView(frame: scroll.contentView.bounds)
text.isEditable = false
text.isSelectable = true
text.isRichText = false
text.font = .systemFont(ofSize: 15)
text.textContainerInset = NSSize(width: 12, height: 12)
text.isVerticallyResizable = true
text.isHorizontallyResizable = false
text.autoresizingMask = [.width]
text.textContainer?.widthTracksTextView = true
text.string = "From: \(mail.from)\nTo: \(mail.to)\nSubject: \(mail.subject)\n\n\(mail.body)"
scroll.documentView = text
let cancel = NSButton(title: "Cancel", target: review, action: #selector(Review.cancel))
let send = NSButton(title: "Send email", target: review, action: #selector(Review.approve))
cancel.frame = NSRect(x: 308, y: 20, width: 116, height: 36)
send.frame = NSRect(x: 432, y: 20, width: 126, height: 36)
cancel.keyEquivalent = "\r"
for view in [title, scroll, cancel, send] { window.contentView?.addSubview(view) }
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
app.run()
exit(1)
