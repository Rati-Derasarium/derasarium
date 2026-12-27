import UIKit
import Capacitor
import WebKit
import AuthenticationServices

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = PlayerBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

private final class PlayerBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(OnlinePlayerPlugin())
    }
}

@objc(OnlinePlayerPlugin)
final class OnlinePlayerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "OnlinePlayerPlugin"
    let jsName = "OnlinePlayer"
    let pluginMethods = [CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)]
    private weak var player: OnlinePlayerViewController?

    @objc func open(_ call: CAPPluginCall) {
        guard let tab = call.getString("tab"), let selection = OnlinePlayerViewController.Tab(rawValue: tab) else {
            call.reject("Choose a valid online tab.", "INVALID_TAB")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self, let presenter = self.bridge?.viewController,
                  presenter.viewIfLoaded?.window != nil else {
                call.reject("The online player is unavailable.", "UNAVAILABLE")
                return
            }
            if self.player != nil {
                call.resolve()
                return
            }
            guard presenter.presentedViewController == nil, !presenter.isBeingDismissed else {
                call.reject("The online player is unavailable.", "UNAVAILABLE")
                return
            }
            let player = OnlinePlayerViewController(tab: selection)
            self.player = player
            presenter.present(player, animated: true) {
                call.resolve()
            }
        }
    }
}

private final class OnlinePlayerViewController: UIViewController, WKNavigationDelegate, WKUIDelegate,
                                                ASWebAuthenticationPresentationContextProviding {
    enum Tab: String {
        case account
        case play
        case tournaments
    }

    private static let host = "staging.derasarium.com"
    private static let onlinePath = "/mobile/online"
    private static let offlinePath = "/mobile/play"
    private static let socialStartPattern =
        #"\Ahttps://api-staging[.]derasarium[.]com/api/auth/social/(?:google|apple)/start[?]target=native&challenge=[A-Za-z0-9_-]{43}\z"#
    private static let socialReturnScheme = "derasarium-staging"
    private static let socialReturnPrefix = "\(socialReturnScheme)://signin/return?ticket="
    private static let socialTicketPattern = #"\A(?:[A-Za-z0-9_-]{43}|cancelled|failed)\z"#
    private static let socialClickObserver = """
        (() => {
            if (location.origin !== 'https://staging.derasarium.com' || location.pathname !== '/mobile/online') return;
            let click;
            document.addEventListener('click', event => {
                if (!event.isTrusted) return;
                const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement);
                click = anchor && { event, href: anchor.href, time: performance.now() };
            }, true);
            Object.defineProperty(window, 'derasariumSocialClick', {
                value(href) {
                    const tapped = click;
                    click = undefined;
                    return !!tapped && !tapped.event.defaultPrevented && tapped.href === href
                        && performance.now() - tapped.time <= 1500;
                }
            });
        })()
        """
    private static let loadTimeout: TimeInterval = 30
    private static let canvas = UIColor(red: 7 / 255, green: 10 / 255, blue: 16 / 255, alpha: 1)
    private static let accent = UIColor(red: 52 / 255, green: 211 / 255, blue: 153 / 255, alpha: 1)
    private static let text = UIColor(red: 243 / 255, green: 246 / 255, blue: 252 / 255, alpha: 1)
    private static let secondary = UIColor(red: 203 / 255, green: 213 / 255, blue: 225 / 255, alpha: 1)

    // Keep WebKit cookies away from Capacitor's default-store cookie observer.
    private static let websiteDataStore: WKWebsiteDataStore = {
        if #available(iOS 17.0, *) {
            let onlineStore = UUID(uuidString: "98FAFD50-405E-48D1-A915-E63B04778AC1")!
            return WKWebsiteDataStore(forIdentifier: onlineStore)
        }
        return .nonPersistent()
    }()

    private let tab: Tab
    private let statusView = UIView()
    private var player: WKWebView?
    private var activeNavigation: WKNavigation?
    private var committedOnlineDocument = false
    private var socialSession: ASWebAuthenticationSession?
    private var socialAttempt: UUID?
    private var timeout: DispatchWorkItem?
    private var closing = false

    init(tab: Tab) {
        self.tab = tab
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        isModalInPresentation = true
        overrideUserInterfaceStyle = .dark
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Use init(tab:).")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.canvas
        statusView.backgroundColor = Self.canvas
        view.addSubview(statusView)
        pinToPlayerArea(statusView)
        loadPlayer()
    }

    private func pinToPlayerArea(_ content: UIView) {
        content.translatesAutoresizingMaskIntoConstraints = false
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: safe.topAnchor),
            content.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            content.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
    }

    private func loadPlayer() {
        disposePlayer()
        renderStatus(failed: false)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = Self.websiteDataStore
        config.applicationNameForUserAgent = "DerasariumPlayer/6"
        config.userContentController.addUserScript(WKUserScript(
            source: Self.socialClickObserver, injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.allowsInlineMediaPlayback = true
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.backgroundColor = Self.canvas
        webView.isOpaque = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        player = webView
        view.insertSubview(webView, belowSubview: statusView)
        pinToPlayerArea(webView)
        guard let url = URL(string: "https://\(Self.host)\(Self.onlinePath)?tab=\(tab.rawValue)") else {
            failLoad(webView)
            return
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Self.loadTimeout)
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        watchLoad(webView)
        activeNavigation = webView.load(request)
        if activeNavigation == nil {
            failLoad(webView)
        }
    }

    private func watchLoad(_ webView: WKWebView) {
        timeout?.cancel()
        let work = DispatchWorkItem { [weak self, weak webView] in
            guard let webView else { return }
            self?.failLoad(webView)
        }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.loadTimeout, execute: work)
    }

    private func failLoad(_ webView: WKWebView) {
        guard webView === player, !closing else { return }
        disposePlayer()
        renderStatus(failed: true)
    }

    private func disposePlayer() {
        timeout?.cancel()
        timeout = nil
        activeNavigation = nil
        invalidateOnlineDocument()
        let webView = player
        player = nil
        webView?.navigationDelegate = nil
        webView?.uiDelegate = nil
        webView?.stopLoading()
        webView?.removeFromSuperview()
    }

    private func closePlayer() {
        guard !closing else { return }
        closing = true
        disposePlayer()
        dismiss(animated: true)
    }

    private func renderStatus(failed: Bool) {
        statusView.subviews.forEach { $0.removeFromSuperview() }
        statusView.isHidden = false
        let actions = UIStackView()
        actions.axis = .vertical
        actions.alignment = .center
        actions.spacing = 8
        actions.translatesAutoresizingMaskIntoConstraints = false
        statusView.addSubview(actions)
        NSLayoutConstraint.activate([
            actions.centerXAnchor.constraint(equalTo: statusView.centerXAnchor),
            actions.centerYAnchor.constraint(equalTo: statusView.centerYAnchor),
            actions.leadingAnchor.constraint(greaterThanOrEqualTo: statusView.leadingAnchor, constant: 16),
            actions.trailingAnchor.constraint(lessThanOrEqualTo: statusView.trailingAnchor, constant: -16),
        ])

        if !failed {
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.color = Self.accent
            spinner.startAnimating()
            actions.addArrangedSubview(spinner)
        }
        let title = statusLabel(failed ? "Online play is unavailable" : "Opening online play…", style: .headline, color: Self.text)
        title.accessibilityTraits.insert(.header)
        actions.addArrangedSubview(title)
        if failed {
            actions.addArrangedSubview(statusLabel("Check your connection and try again.", style: .subheadline, color: Self.secondary))
            actions.addArrangedSubview(statusButton("Retry") { [weak self] in self?.loadPlayer() })
            UIAccessibility.post(notification: .screenChanged, argument: title)
        }
        actions.addArrangedSubview(statusButton("Back to practice") { [weak self] in self?.closePlayer() })
    }

    private func statusLabel(_ title: String, style: UIFont.TextStyle, color: UIColor) -> UILabel {
        let label = UILabel()
        label.text = title
        label.font = .preferredFont(forTextStyle: style)
        label.adjustsFontForContentSizeCategory = true
        label.textAlignment = .center
        label.textColor = color
        label.numberOfLines = 0
        return label
    }

    private func statusButton(_ title: String, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.tintColor = Self.accent
        button.titleLabel?.font = .preferredFont(forTextStyle: .body)
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }

    private static func trustedPath(_ url: URL?) -> String? {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https", parts.percentEncodedHost?.lowercased() == host,
              parts.port == nil || parts.port == 443, parts.user == nil, parts.password == nil else {
            return nil
        }
        return parts.percentEncodedPath
    }

    private static func supportedSubframe(_ url: URL?) -> Bool {
        url?.scheme?.lowercased() == "https"
            || url?.absoluteString == "about:blank"
            || url?.absoluteString == "about:srcdoc"
    }

    private static func isSocialStart(_ url: URL?) -> Bool {
        guard let url, url.host?.lowercased() == "api-staging.derasarium.com" else { return false }
        // The API router also matches case variants and an optional trailing slash.
        var path = url.path.lowercased()
        if path.hasSuffix("/") { path.removeLast() }
        return path == "/api/auth/social/google/start" || path == "/api/auth/social/apple/start"
    }

    private func hasTrustedDocument(_ webView: WKWebView) -> Bool {
        webView === player && !closing && committedOnlineDocument && Self.trustedPath(webView.url) == Self.onlinePath
    }

    private func invalidateOnlineDocument() {
        committedOnlineDocument = false
        socialAttempt = nil
        let session = socialSession
        socialSession = nil
        session?.cancel()
    }

    private func startSocialSignIn(_ url: URL, in webView: WKWebView) {
        guard socialAttempt == nil, hasTrustedDocument(webView), viewIfLoaded?.window != nil else { return }
        let attempt = UUID()
        socialAttempt = attempt
        webView.callAsyncJavaScript("""
            if (window.derasariumSocialClick?.(href) !== true) return false;
            window.derasariumSocialAttempt = attempt;
            return true;
            """, arguments: ["href": url.absoluteString, "attempt": attempt.uuidString], in: nil, in: .page) {
            [weak self, weak webView] result in
            guard let self, let webView, self.socialAttempt == attempt else { return }
            guard self.hasTrustedDocument(webView), case .success(let accepted) = result, accepted as? Bool == true else {
                self.socialAttempt = nil
                return
            }
            self.openSocialSession(url, attempt: attempt, in: webView)
        }
    }

    private func openSocialSession(_ url: URL, attempt: UUID, in webView: WKWebView) {
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.socialReturnScheme) {
            [weak self, weak webView] callback, error in
            DispatchQueue.main.async {
                guard let self, let webView else { return }
                let ticket: String
                if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                    ticket = "cancelled"
                } else {
                    ticket = Self.socialTicket(callback) ?? "failed"
                }
                self.completeSocialSignIn(ticket, attempt: attempt, in: webView)
            }
        }
        session.presentationContextProvider = self
        socialSession = session
        if !session.start() {
            completeSocialSignIn("failed", attempt: attempt, in: webView)
        }
    }

    private static func socialTicket(_ callback: URL?) -> String? {
        guard let value = callback?.absoluteString, value.hasPrefix(socialReturnPrefix) else { return nil }
        let ticket = String(value.dropFirst(socialReturnPrefix.count))
        return ticket.range(of: socialTicketPattern, options: .regularExpression) != nil ? ticket : nil
    }

    private func completeSocialSignIn(_ ticket: String, attempt: UUID, in webView: WKWebView) {
        guard socialAttempt == attempt else { return }
        socialAttempt = nil
        socialSession = nil
        guard hasTrustedDocument(webView) else { return }
        webView.callAsyncJavaScript("""
            if (window.derasariumSocialAttempt === attempt && location.origin === 'https://staging.derasarium.com'
                && location.pathname === '/mobile/online') {
                delete window.derasariumSocialAttempt;
                window.dispatchEvent(new CustomEvent('derasarium:social', { detail: ticket }));
            }
            """, arguments: ["attempt": attempt.uuidString, "ticket": ticket], in: nil, in: .page, completionHandler: nil)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        viewIfLoaded?.window ?? ASPresentationAnchor()
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === player, !closing, let target = action.targetFrame else {
            decisionHandler(.cancel)
            return
        }
        let url = action.request.url
        if let url, Self.isSocialStart(url) {
            decisionHandler(.cancel)
            if target.isMainFrame, action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
               Self.trustedPath(action.sourceFrame.request.url) == Self.onlinePath,
               action.request.httpMethod == "GET",
               url.absoluteString.range(of: Self.socialStartPattern, options: .regularExpression) != nil {
                startSocialSignIn(url, in: webView)
            }
            return
        }
        if !target.isMainFrame {
            decisionHandler(Self.supportedSubframe(url) ? .allow : .cancel)
            return
        }
        let path = Self.trustedPath(url)
        guard path == Self.onlinePath, action.request.httpMethod == "GET" else {
            decisionHandler(.cancel)
            if path == Self.offlinePath { closePlayer() }
            return
        }
        invalidateOnlineDocument()
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard webView === player, !closing else {
            decisionHandler(.cancel)
            return
        }
        if Self.isSocialStart(response.response.url) {
            decisionHandler(.cancel)
            return
        }
        if !response.isForMainFrame {
            decisionHandler(Self.supportedSubframe(response.response.url) ? .allow : .cancel)
            return
        }
        let path = Self.trustedPath(response.response.url)
        guard path == Self.onlinePath, response.canShowMIMEType,
              let http = response.response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            decisionHandler(.cancel)
            if path == Self.offlinePath { closePlayer() }
            else { failLoad(webView) }
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }

    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping @MainActor (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let method = challenge.protectionSpace.authenticationMethod
        completionHandler(method == NSURLAuthenticationMethodServerTrust ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard webView === player, !closing else { return }
        invalidateOnlineDocument()
        activeNavigation = navigation
        watchLoad(webView)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === player, activeNavigation === navigation, !closing else { return }
        guard Self.trustedPath(webView.url) == Self.onlinePath else {
            failLoad(webView)
            return
        }
        timeout?.cancel()
        timeout = nil
        committedOnlineDocument = true
        statusView.isHidden = true
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard activeNavigation === navigation else { return }
        if (error as NSError).code != NSURLErrorCancelled { failLoad(webView) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFail: navigation, withError: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        failLoad(webView)
    }
}
