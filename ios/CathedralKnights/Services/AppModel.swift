import Foundation
import Observation
#if os(iOS)
import PassKit
#endif
import SwiftUI

enum AppTab: String, CaseIterable, Hashable, Identifiable {
    case home, calendar, messages, card, news, dues, mcgivney, resources, join, officers
    /// The installed version and build, help links and the privacy policy.
    case about
    /// Arrange Tabs, listed last under More on iPhone. Not a section of its own, so it's never in a saved order.
    case arrange

    var id: String { rawValue }

    var title: String {
        switch self {
        case .home: "Home"
        case .calendar: "Calendar"
        case .messages: "Messages"
        case .card: "Card"
        case .news: "News"
        case .dues: "Dues"
        case .mcgivney: "McGivney"
        case .resources: "Resources"
        case .join: "Join"
        case .officers: "Officers"
        case .about: "About"
        case .arrange: "Arrange Tabs"
        }
    }

    var symbol: String {
        switch self {
        case .home: "house.fill"
        case .calendar: "calendar"
        case .messages: "bubble.left.and.bubble.right.fill"
        case .card: "person.text.rectangle.fill"
        case .news: "newspaper.fill"
        case .dues: "creditcard.fill"
        case .mcgivney: "cross.fill"
        case .resources: "books.vertical.fill"
        case .join: "hand.wave.fill"
        case .officers: "shield.lefthalf.filled"
        case .about: "info.circle.fill"
        case .arrange: "square.grid.2x2.fill"
        }
    }

    /// Officers is only for a signed-in member the roster marks as an officer.
    func isShown(to member: MemberProfile?) -> Bool {
        self != .officers || member?.isOfficer == true
    }

    /// The order a member can rearrange in Arrange Tabs. On iPhone the first four sit in the
    /// tab bar and the rest are under More.
    static let defaultOrder: [AppTab] = allCases.filter { $0 != .arrange }

    /// Fills in tabs a saved order doesn't know about (added in a later version) and drops duplicates.
    static func normalized(_ order: [AppTab]) -> [AppTab] {
        var seen = Set<AppTab>()
        let kept = order.filter { $0 != .arrange && seen.insert($0).inserted }
        return kept + defaultOrder.filter { !seen.contains($0) }
    }
}

@MainActor
@Observable
final class AppModel {
    // Content
    var config: CouncilConfig?
    var events: [CalendarEvent] = []
    var news: [NewsItem] = []
    var messages: [CouncilMessage] = []
    var lastError: String?
    var isRefreshing = false

    // Member
    private(set) var token: String?
    private(set) var member: MemberProfile?
    var duesMessage: String?

    // Navigation
    var selectedTab: AppTab = .home
    var showTabEditor = false

    var tabOrder: [AppTab] = AppModel.loadTabOrder() {
        didSet { UserDefaults.standard.set(tabOrder.map(\.rawValue), forKey: "tabOrder") }
    }

    private static func loadTabOrder() -> [AppTab] {
        // Screenshots always use the standard order.
        if ProcessInfo.processInfo.arguments.contains("-screenshots") { return AppTab.defaultOrder }
        let saved = (UserDefaults.standard.stringArray(forKey: "tabOrder") ?? []).compactMap(AppTab.init(rawValue:))
        return AppTab.normalized(saved)
    }
    var focusedMessageID: Int?

    /// The tabs this member sees, in his order. Officers shows only for officers, and goes away when he signs out.
    var visibleTabs: [AppTab] {
        let shownTo = isSignedIn ? self.member : nil
        return AppTab.normalized(tabOrder).filter { $0.isShown(to: shownTo) } + (Self.isPhone ? [.arrange] : [])
    }

    /// The tab bar on iPhone has room for four tabs and More; iPad and the Mac show every tab.
    static var isPhone: Bool {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .phone
        #else
        false
        #endif
    }

    /// Whether iPhone lists this tab under More, which already gives it a navigation bar.
    func isUnderMore(_ tab: AppTab) -> Bool {
        let tabs = visibleTabs
        return Self.isPhone && tabs.count > 5 && (tabs.firstIndex(of: tab) ?? 0) >= 4
    }

    var reminderPrefs = ReminderPreferences.load() {
        didSet {
            reminderPrefs.save()
            Task { await ReminderScheduler.reschedule(events: events, prefs: reminderPrefs) }
        }
    }

    var api: APIClient { APIClient(token: token) }
    var isSignedIn: Bool { token != nil && member != nil }

    var passTypeIdentifier: String {
        Bundle.main.object(forInfoDictionaryKey: "CKPassTypeIdentifier") as? String ?? ""
    }

    init() {
        token = Keychain.data(for: "session").flatMap { String(data: $0, encoding: .utf8) }
        member = Keychain.data(for: "member").flatMap { try? APIClient.decoder.decode(MemberProfile.self, from: $0) }
        // Members signed in before the widgets existed get their card on the widgets right away, even offline.
        WidgetSync.publish(member: token != nil ? member : nil)
    }

    // MARK: Content

    func refreshAll() async {
        isRefreshing = true
        defer { isRefreshing = false }
        let client = api
        async let c = try? client.config()
        async let e = try? client.events()
        async let n = try? client.news()
        async let m = try? client.messages()
        let (cfg, ev, nw, msg) = await (c, e, n, m)
        if let cfg { config = cfg }
        if let ev { events = ev.events }
        if let nw { news = nw }
        if let msg {
            messages = msg.filter { $0.isLive() }
            settleReadMessages()
        }
        lastError = (ev == nil && msg == nil) ? APIError.offline.localizedDescription : nil
        WidgetSync.publish(config: cfg, events: ev?.events, messages: msg)
        if ev != nil { await ReminderScheduler.reschedule(events: events, prefs: reminderPrefs) }
        if token != nil { await refreshMember() }
    }

    /// Used by background refresh to keep reminders current even if the app isn't opened.
    func refreshEventsAndReminders() async {
        guard let ev = try? await api.events() else { return }
        events = ev.events
        WidgetSync.publish(config: nil, events: events, messages: nil)
        await ReminderScheduler.reschedule(events: events, prefs: reminderPrefs)
    }

    var upcomingEvents: [CalendarEvent] { events.filter { $0.end >= .now } }
    var nextEvent: CalendarEvent? { upcomingEvents.first }
    var joinableMeeting: CalendarEvent? { events.first { $0.isJoinable() } }

    // MARK: Read and unread messages

    /// The messages he has read on this device. A message is read once he opens it (or a notification or widget opens
    /// it for him), and he can mark one as read or unread, or every one as read. Kept on the device only.
    private(set) var readMessageIDs: Set<Int> = Set(UserDefaults.standard.array(forKey: "readMessageIDs") as? [Int] ?? []) {
        didSet { UserDefaults.standard.set(Array(readMessageIDs).sorted(), forKey: "readMessageIDs") }
    }

    var unreadMessages: Int { messages.filter { !isRead($0) }.count }

    func isRead(_ message: CouncilMessage) -> Bool { readMessageIDs.contains(message.id) }

    func markRead(_ message: CouncilMessage) {
        if !readMessageIDs.contains(message.id) { readMessageIDs.insert(message.id) }
    }

    /// He opened a message (tapped it, its link, a notification or a widget): it's read, and the server counts the
    /// open once, with this device's reader code, so officers see how many phones opened it.
    func opened(_ message: CouncilMessage) {
        markRead(message)
        guard !reportedMessageIDs.contains(message.id) else { return }
        reportedMessageIDs.insert(message.id)
        let client = api
        let reader = Self.messageReader
        Task.detached { try? await client.reportRead(messageID: message.id, reader: reader) }
    }

    /// The messages whose open was sent to the server, so each is sent once. Forgotten with the message.
    @ObservationIgnored private var reportedMessageIDs: Set<Int> = Set(UserDefaults.standard.array(forKey: "reportedMessageIDs") as? [Int] ?? []) {
        didSet { UserDefaults.standard.set(Array(reportedMessageIDs).sorted(), forKey: "reportedMessageIDs") }
    }

    /// A random code made once on this device for the open counts: not the member number, and not tied to him.
    private static var messageReader: String {
        if let id = UserDefaults.standard.string(forKey: "messageReaderID") { return id }
        let id = UUID().uuidString
        UserDefaults.standard.set(id, forKey: "messageReaderID")
        return id
    }

    func markUnread(_ message: CouncilMessage) {
        if readMessageIDs.contains(message.id) { readMessageIDs.remove(message.id) }
    }

    func markAllMessagesRead() {
        let all = readMessageIDs.union(messages.map(\.id))
        if all != readMessageIDs { readMessageIDs = all }
    }

    /// After a refresh: up to 1.5 the app counted every message up to the newest one he'd seen as read, so those stay
    /// read, once. Then it forgets messages that are no longer showing, so the list doesn't grow for ever.
    private func settleReadMessages() {
        var read = readMessageIDs
        let legacySeen = UserDefaults.standard.integer(forKey: "lastSeenMessageID")
        if legacySeen > 0 {
            read.formUnion(messages.map(\.id).filter { $0 <= legacySeen })
            UserDefaults.standard.removeObject(forKey: "lastSeenMessageID")
        }
        read.formIntersection(messages.map(\.id))
        if read != readMessageIDs { readMessageIDs = read }
        let reported = reportedMessageIDs.intersection(messages.map(\.id))
        if reported != reportedMessageIDs { reportedMessageIDs = reported }
    }

    func togglePinned(_ event: CalendarEvent) {
        if reminderPrefs.pinnedEventUIDs.contains(event.uid) { reminderPrefs.pinnedEventUIDs.remove(event.uid) }
        else { reminderPrefs.pinnedEventUIDs.insert(event.uid) }
    }

    // MARK: Member

    func signIn(memberNumber: String, lastName: String) async throws {
        let res = try await APIClient().verify(memberNumber: memberNumber.filter(\.isNumber), lastName: lastName)
        store(token: res.token, member: res.member)
        duesMessage = res.duesMessage
        await PushRegistration.shared.sendTokenIfNeeded(api: api)
        // Messages meant for some members (officers, say) come once he's signed in.
        if let msg = try? await api.messages() {
            messages = msg.filter { $0.isLive() }
            settleReadMessages()
            WidgetSync.publish(config: nil, events: nil, messages: msg)
        }
    }

    /// "I just paid my dues": his card is good for the grace period while the Financial Secretary records the payment.
    func claimDuesPaid() async throws {
        let res = try await api.claimDuesPaid()
        store(token: token, member: res.member)
        duesMessage = res.duesMessage
        await refreshWalletCards(force: true)
    }

    func refreshMember() async {
        do {
            let me = try await api.me()
            store(token: token, member: me.member)
            duesMessage = me.duesMessage
            await refreshWalletCards()
        } catch let error as APIError where error.isUnauthorized {
            signOutLocally()
        } catch {
            // Offline: keep the cached profile so the card still shows.
        }
    }

    func signOut() async {
        await api.signOut()
        signOutLocally()
    }

    private func signOutLocally() {
        store(token: nil, member: nil)
        duesMessage = nil
        messages.removeAll { $0.limited == true }
    }

    private func store(token: String?, member: MemberProfile?) {
        self.token = token
        self.member = member
        Keychain.set(token.map { Data($0.utf8) }, for: "session")
        Keychain.set(member.flatMap { try? APIClient.encoder.encode($0) }, for: "member")
        WidgetSync.publish(member: member)
        // Signing out, or no longer being marked an officer, takes the Officers tab away.
        if !selectedTab.isShown(to: token != nil ? member : nil) { selectedTab = .home }
    }

    // MARK: Wallet

    /// Opens the member's Council card in Apple Wallet (from the Membership Card widget). Shows the Card tab
    /// instead when the card isn't in Wallet yet, so he can add it.
    func openCardInWallet() {
        selectedTab = .card
        #if os(iOS)
        let passes = walletPasses()
        let council = passes.first { !$0.localizedDescription.localizedCaseInsensitiveContains("Fourth Degree") } ?? passes.first
        if let url = council?.passURL { Platform.open(url) }
        #endif
    }

    #if os(macOS)
    /// The Mac has no Apple Wallet: cards are added from the app on iPhone.
    func refreshWalletCards(force: Bool = false) async {}
    #else

    /// Passes for this council already in the member's Wallet.
    func walletPasses() -> [PKPass] {
        guard PKPassLibrary.isPassLibraryAvailable() else { return [] }
        return PKPassLibrary().passes().filter { $0.passTypeIdentifier == passTypeIdentifier }
    }

    /// Backup for Wallet's own update push: re-downloads the member's cards and replaces the copies
    /// already in Wallet, at most every 6 hours (and right after dues change). Cards not in Wallet are untouched.
    func refreshWalletCards(force: Bool = false) async {
        guard let member, member.duesCurrent, PKPassLibrary.isPassLibraryAvailable() else { return }
        let key = "walletRefresh-\(member.memberNumber)"
        let stamp = "\(member.duesPaidThrough)|\(member.degree)|\(member.name)"
        let defaults = UserDefaults.standard
        let last = defaults.double(forKey: key + ".at")
        let changed = defaults.string(forKey: key + ".stamp") != stamp
        guard force || changed || Date().timeIntervalSince1970 - last > 6 * 3600 else { return }
        let library = PKPassLibrary()
        let inWallet = walletPasses()
        guard !inWallet.isEmpty, let fresh = try? await downloadPasses() else { return }
        for pass in fresh where inWallet.contains(where: { $0.serialNumber == pass.serialNumber }) {
            library.replacePass(with: pass)
        }
        defaults.set(Date().timeIntervalSince1970, forKey: key + ".at")
        defaults.set(stamp, forKey: key + ".stamp")
    }

    /// Downloads the member's signed card(s): Council for everyone, plus Assembly for 4th degree.
    func downloadPasses() async throws -> [PKPass] {
        guard let member else { return [] }
        var out: [PKPass] = []
        for kind in member.passes {
            out.append(try PKPass(data: try await api.passData(kind)))
        }
        return out
    }
    #endif
}
