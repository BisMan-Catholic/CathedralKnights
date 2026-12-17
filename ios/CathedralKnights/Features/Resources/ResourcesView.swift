import SwiftUI
import WebKit

/// Catholic Resources tab: the council website's resources page (cathedralknights.church/resources).
///
/// Officers keep that page up to date on the website: the day's readings, Catholic news, Bishop
/// Barron's reflections, videos and Catholic radio. Most of it is feeds and players embedded from
/// other sites, so the tab shows the page itself in a web view instead of copying it into the app.
/// Links within the council's site stay in the tab (with a Back button); links to other sites open
/// in Safari over it, and mail or phone links go to their apps. Nothing is kept between launches.
struct ResourcesView: View {
    @Environment(AppModel.self) private var model

    static let defaultURL = URL(string: "https://cathedralknights.church/resources")!

    var body: some View {
        // The server can point the tab somewhere else (LINK_RESOURCES); older servers don't send it.
        let url = model.config?.links.resources ?? Self.defaultURL
        ResourcesPage(home: url).id(url)
    }
}

/// What the tab does with a link or page load in the web view. Kept apart from WebKit so it can be tested.
enum ResourcesLinkPolicy {
    enum Action: Equatable {
        /// Load it in the web view (the page itself, its embedded players, or another page of the council's site).
        case load
        /// Open it in Safari over the tab.
        case openInSafari(URL)
        /// Hand it to another app (mail, phone, Maps…).
        case openOutside(URL)
        /// Do nothing.
        case ignore
    }

    /// - Parameters:
    ///   - isMainFrame: the page itself rather than an embedded frame (a video or radio player).
    ///   - tapped: the member tapped a link, rather than the page loading, redirecting or reloading.
    static func action(for url: URL?, home: URL, isMainFrame: Bool, tapped: Bool) -> Action {
        guard let url, let scheme = url.scheme?.lowercased() else { return .ignore }
        switch scheme {
        case "http", "https":
            if !isMainFrame || !tapped || isCouncilSite(url, home: home) { return .load }
            return .openInSafari(url)
        case "about", "blob", "data":
            // Blank and generated frames inside the page.
            return isMainFrame ? .ignore : .load
        default:
            return tapped ? .openOutside(url) : .ignore
        }
    }

    /// The same site as the resources page, with or without "www.".
    static func isCouncilSite(_ url: URL, home: URL) -> Bool {
        func site(_ u: URL) -> String? {
            guard let host = u.host?.lowercased() else { return nil }
            return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        }
        guard let a = site(url), let b = site(home) else { return false }
        return a == b
    }
}

private struct ResourcesPage: View {
    @State private var browser: ResourcesBrowser

    init(home: URL) {
        _browser = State(initialValue: ResourcesBrowser(home: home))
    }

    var body: some View {
        @Bindable var browser = browser
        NavigationStack {
            ZStack {
                WebViewContainer(webView: browser.webView)
                if let error = browser.loadError {
                    ContentUnavailableView {
                        Label("Couldn't Load Catholic Resources", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Try Again") { browser.reload() }
                            .buttonStyle(.borderedProminent)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.background)
                } else if !browser.hasLoaded {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(.background)
                }
            }
            .navigationTitle("Catholic Resources")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .leadingBar) {
                    if browser.canGoBack {
                        Button { browser.goBack() } label: {
                            Label("Back", systemImage: "chevron.backward")
                        }
                    }
                }
            }
            .safariSheet(item: $browser.safariURL)
            .task { browser.loadIfNeeded() }
        }
    }
}

/// The web view, its state and what the tab does with links.
@MainActor
@Observable
final class ResourcesBrowser {
    let home: URL
    var hasLoaded = false
    var canGoBack = false
    var loadError: String?
    var safariURL: URL?

    @ObservationIgnored let webView: WKWebView
    @ObservationIgnored private let delegate = ResourcesWebDelegate()

    init(home: URL) {
        self.home = home
        let configuration = WKWebViewConfiguration()
        // No cookies or site data are kept once the app quits.
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        #if os(iOS)
        configuration.allowsInlineMediaPlayback = true
        #endif
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = delegate
        webView.uiDelegate = delegate
        #if os(iOS)
        let refresh = UIRefreshControl()
        refresh.addTarget(delegate, action: #selector(ResourcesWebDelegate.pulledToRefresh(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh
        #endif
        delegate.browser = self
    }

    func loadIfNeeded() {
        guard webView.url == nil, !webView.isLoading else { return }
        webView.load(URLRequest(url: home))
    }

    func reload() {
        loadError = nil
        if webView.url == nil { webView.load(URLRequest(url: home)) } else { webView.reload() }
    }

    func goBack() { webView.goBack() }

    private func endRefreshing() {
        #if os(iOS)
        webView.scrollView.refreshControl?.endRefreshing()
        #endif
    }

    func handle(_ action: ResourcesLinkPolicy.Action) {
        switch action {
        case .load, .ignore: break
        case let .openInSafari(url): safariURL = url
        case let .openOutside(url): Platform.open(url)
        }
    }

    fileprivate func pageChanged() {
        canGoBack = webView.canGoBack
    }

    fileprivate func finished() {
        hasLoaded = true
        loadError = nil
        pageChanged()
        endRefreshing()
    }

    fileprivate func failed(_ error: Error) {
        endRefreshing()
        pageChanged()
        let nsError = error as NSError
        // A tap that started another load, or a link the tab opened elsewhere, isn't a failure.
        if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCancelled { return }
        if nsError.domain == "WebKitErrorDomain", nsError.code == 102 { return }
        // Once the page has shown, keep it on screen rather than replacing it with an error.
        if !hasLoaded { loadError = error.localizedDescription }
    }
}

@MainActor
private final class ResourcesWebDelegate: NSObject, WKNavigationDelegate, WKUIDelegate {
    weak var browser: ResourcesBrowser?

    #if os(iOS)
    @objc func pulledToRefresh(_ sender: UIRefreshControl) {
        browser?.reload()
    }
    #endif

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        // A link that opens a new window is handled in createWebViewWith below.
        guard let frame = navigationAction.targetFrame, let browser else { return .allow }
        let action = ResourcesLinkPolicy.action(
            for: navigationAction.request.url,
            home: browser.home,
            isMainFrame: frame.isMainFrame,
            tapped: navigationAction.navigationType == .linkActivated
        )
        if action == .load { return .allow }
        browser.handle(action)
        return .cancel
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let browser else { return nil }
        let action = ResourcesLinkPolicy.action(
            for: navigationAction.request.url, home: browser.home, isMainFrame: true, tapped: true
        )
        if action == .load { webView.load(navigationAction.request) } else { browser.handle(action) }
        return nil
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        browser?.pageChanged()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        browser?.finished()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        browser?.failed(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        browser?.failed(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
}

/// Shows a web view the caller keeps, so it survives SwiftUI redrawing the tab.
struct WebViewContainer {
    let webView: WKWebView
}

#if os(iOS)
extension WebViewContainer: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
#else
extension WebViewContainer: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}
#endif
