import Messages
import UIKit

/// Cathedral Knights stickers in iMessage: council and assembly emblems, McGivney Guild, and the app icon.
final class MessagesViewController: MSMessagesAppViewController {
    private let browser = StickerBrowserViewController(stickerSize: .regular)

    override func viewDidLoad() {
        super.viewDidLoad()
        browser.willMove(toParent: self)
        addChild(browser)
        browser.view.frame = view.bounds
        browser.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(browser.view)
        browser.didMove(toParent: self)
    }
}
