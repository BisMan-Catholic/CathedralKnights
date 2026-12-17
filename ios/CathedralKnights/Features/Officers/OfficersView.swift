import SwiftUI
import UIKit
import WebKit

/// Officers tab: the council's officer dashboard (the server's /admin), shown only to members the roster marks as
/// officers.
///
/// Being an officer on the roster only shows the tab. The dashboard still asks for his own officer account, with its
/// passkey or code, exactly as in a browser; the app's member sign-in grants nothing there. The dashboard remembers him
/// like a browser would until it signs him out after being left idle.
struct OfficersView: View {
    @State private var browser: OfficersBrowser

    init() {
        _browser = State(initialValue: OfficersBrowser(home: APIClient.configuredBaseURL.appending(path: "admin")))
    }

    var body: some View {
        @Bindable var browser = browser
        NavigationStack {
            ZStack {
                WebViewContainer(webView: browser.webView)
                if let error = browser.loadError {
                    ContentUnavailableView {
                        Label("Couldn't Open the Dashboard", systemImage: "wifi.exclamationmark")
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
            .navigationTitle("Officers")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if browser.canGoBack {
                        Button { browser.goBack() } label: { Label("Back", systemImage: "chevron.backward") }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { browser.reload() } label: { Label("Reload", systemImage: "arrow.clockwise") }
                }
            }
            .sheet(item: $browser.download) { file in
                ShareSheet(items: [file.url]).ignoresSafeArea()
            }
            .task { browser.loadIfNeeded() }
        }
    }
}

/// What the tab does with a link: pages of the council's server stay in the tab, anything else opens outside the app.
enum OfficersLinkPolicy {
    static func staysInTab(_ url: URL?, home: URL) -> Bool {
        guard let url, let scheme = url.scheme?.lowercased() else { return false }
        if scheme == "about" || scheme == "blob" || scheme == "data" { return true }
        return scheme == "https" && url.host?.lowercased() == home.host?.lowercased()
    }

    /// A file to save rather than a page to show, like Download CSV or a backup.
    static func isDownload(_ response: URLResponse, canShow: Bool) -> Bool {
        let disposition = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        return !canShow || disposition.lowercased().hasPrefix("attachment")
    }
}

/// A downloaded file, offered with the share sheet so he can save it to Files or send it.
struct DownloadedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

@MainActor
@Observable
final class OfficersBrowser {
    let home: URL
    var hasLoaded = false
    var canGoBack = false
    var loadError: String?
    var download: DownloadedFile?

    @ObservationIgnored let webView: WKWebView
    @ObservationIgnored private let delegate = OfficersWebDelegate()

    init(home: URL) {
        self.home = home
        // The default store keeps the dashboard's sign-in between launches, as a browser does.
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = delegate
        webView.uiDelegate = delegate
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

    fileprivate func pageChanged() { canGoBack = webView.canGoBack }

    fileprivate func finished() {
        hasLoaded = true
        loadError = nil
        pageChanged()
    }

    fileprivate func failed(_ error: Error) {
        pageChanged()
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCancelled { return }
        // "Frame load interrupted": a page that became a download.
        if nsError.domain == "WebKitErrorDomain", nsError.code == 102 { return }
        if !hasLoaded { loadError = error.localizedDescription }
    }

    fileprivate func downloaded(_ url: URL) { download = DownloadedFile(url: url) }
}

@MainActor
private final class OfficersWebDelegate: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    weak var browser: OfficersBrowser?
    private var destinations: [ObjectIdentifier: URL] = [:]

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let browser, let url = navigationAction.request.url else { return .cancel }
        if OfficersLinkPolicy.staysInTab(url, home: browser.home) { return .allow }
        // Only a link he tapped leaves the app; anything else trying to load another site is ignored.
        if navigationAction.navigationType == .linkActivated { _ = await UIApplication.shared.open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        // The roster file and backups are downloaded here, where he's signed in, not opened in Safari, where he isn't.
        OfficersLinkPolicy.isDownload(navigationResponse.response, canShow: navigationResponse.canShowMIMEType) ? .download : .allow
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        // A fresh folder for each file, so a name never clashes with an earlier download.
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = (suggestedFilename as NSString).lastPathComponent
        let url = folder.appending(path: name.isEmpty ? "download" : name)
        destinations[ObjectIdentifier(download)] = url
        return url
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = destinations.removeValue(forKey: ObjectIdentifier(download)) { browser?.downloaded(url) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        destinations.removeValue(forKey: ObjectIdentifier(download))
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let browser, let url = navigationAction.request.url else { return nil }
        if OfficersLinkPolicy.staysInTab(url, home: browser.home) { webView.load(navigationAction.request) } else { UIApplication.shared.open(url) }
        return nil
    }

    // The dashboard asks before some changes ("Mark him inactive?"). A web view answers no unless the app shows the question.
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await PageDialog.confirm(message, from: webView)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        await PageDialog.alert(message, from: webView)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { browser?.pageChanged() }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { browser?.finished() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { browser?.failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        browser?.failed(error)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

/// Shows a web page's confirm() and alert() questions as the system's own alerts.
@MainActor
enum PageDialog {
    static func confirm(_ message: String, from webView: WKWebView) async -> Bool {
        guard let presenter = presenter(for: webView) else { return false }
        return await withCheckedContinuation { done in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume(returning: true) })
            presenter.present(alert, animated: true)
        }
    }

    static func alert(_ message: String, from webView: WKWebView) async {
        guard let presenter = presenter(for: webView) else { return }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume() })
            presenter.present(alert, animated: true)
        }
    }

    /// The screen showing the web view, or whatever it's showing on top.
    private static func presenter(for webView: WKWebView) -> UIViewController? {
        var top = webView.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}

/// The system share sheet, for saving a downloaded file to Files or sending it.
private struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
