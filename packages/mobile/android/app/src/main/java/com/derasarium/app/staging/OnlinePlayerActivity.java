package com.derasarium.app.staging;

import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.webkit.ClientCertRequest;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SafeBrowsingResponse;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.ByteArrayInputStream;
import java.lang.ref.WeakReference;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Collections;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONObject;

public final class OnlinePlayerActivity extends AppCompatActivity {
    static final String EXTRA_TAB = "tab";
    private static final String HOST = "staging.derasarium.com";
    private static final String ONLINE_PATH = "/mobile/online";
    private static final String OFFLINE_PATH = "/mobile/play";
    private static final String BACK_EVENT =
        "window.dispatchEvent(new Event('derasarium:back',{cancelable:true}))";
    private static final Pattern SOCIAL_START_URL = Pattern.compile(
        "https://api-staging[.]derasarium[.]com/api/auth/social/(?:google|apple)/start[?]target=native&challenge=[A-Za-z0-9_-]{43}"
    );
    private static final String SOCIAL_OBSERVER = """
        (() => {
            if (location.origin !== 'https://staging.derasarium.com' || location.pathname !== '/mobile/online'
                || window.derasariumSocialNavigation) return;
            let click;
            let attempt;
            document.addEventListener('click', event => {
                if (!event.isTrusted) return;
                const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement);
                click = anchor && { event, href: anchor.href, time: performance.now() };
            }, true);
            Object.defineProperty(window, 'derasariumSocialNavigation', {
                value: Object.freeze({
                    consume(href, id) {
                        const tapped = click;
                        click = undefined;
                        if (!tapped || tapped.event.defaultPrevented || tapped.href !== href
                            || performance.now() - tapped.time > 1500) return false;
                        attempt = id;
                        return true;
                    },
                    deliver(id, ticket) {
                        if (id !== attempt || location.origin !== 'https://staging.derasarium.com'
                            || location.pathname !== '/mobile/online') return;
                        attempt = undefined;
                        window.dispatchEvent(new CustomEvent('derasarium:social', { detail: ticket }));
                    }
                })
            });
        })()
        """;
    private static final long LOAD_TIMEOUT_MS = 30_000;
    private static final long BACK_TIMEOUT_MS = 1_000;
    private static final long SOCIAL_RETURN_GRACE_MS = 750;
    private static final int MATCH_PARENT = FrameLayout.LayoutParams.MATCH_PARENT;
    private static final int WRAP_CONTENT = FrameLayout.LayoutParams.WRAP_CONTENT;
    private static final Map<String, String> NO_STORE = Collections.singletonMap("Cache-Control", "no-store");

    private static WeakReference<OnlinePlayerActivity> awaitingSocialReturn = new WeakReference<>(null);

    private final Handler handler = new Handler(Looper.getMainLooper());
    private FrameLayout container;
    private FrameLayout status;
    private WebView player;
    private String initialUrl;
    private String provisionalUrl;
    private boolean pageVisible;
    private boolean committedOnlineDocument;
    private String socialAttempt;
    private boolean socialBrowserPaused;
    private Runnable loadTimeout;
    private Runnable backTimeout;
    private AlertDialog exitDialog;

    static boolean acceptsTab(String tab) {
        return "account".equals(tab) || "play".equals(tab) || "tournaments".equals(tab);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String tab = getIntent().getStringExtra(EXTRA_TAB);
        if (!acceptsTab(tab)) {
            finish();
            return;
        }
        initialUrl = "https://" + HOST + ONLINE_PATH + "?tab=" + tab;

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        container = new FrameLayout(this);
        container.setBackgroundColor(getColor(R.color.online_player_canvas));
        ViewCompat.setOnApplyWindowInsetsListener(container, (view, insets) -> {
            var safeInsets = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(safeInsets.left, safeInsets.top, safeInsets.right, safeInsets.bottom);
            return insets;
        });
        status = new FrameLayout(this);
        container.addView(status, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        setContentView(container);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handlePlayerBack();
            }
        });
        loadPlayer();
    }

    private void loadPlayer() {
        disposePlayer();
        renderStatus(false);
        try {
            WebView view = new WebView(this);
            player = view;
            view.setBackgroundColor(getColor(R.color.online_player_canvas));
            WebSettings settings = view.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setUserAgentString(settings.getUserAgentString() + " DerasariumPlayer/6");
            settings.setDomStorageEnabled(true);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            // Deny requests for new windows instead of routing them into the current frame.
            settings.setSupportMultipleWindows(true);
            view.setWebChromeClient(new WebChromeClient());
            view.setWebViewClient(new PlayerNavigation());
            CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
            container.addView(view, 0, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
            watchLoad(view, initialUrl);
            view.loadUrl(initialUrl, NO_STORE);
        } catch (RuntimeException error) {
            disposePlayer();
            renderStatus(true);
        }
    }

    private void watchLoad(WebView view, String url) {
        invalidateOnlineDocument();
        cancelLoadTimeout();
        provisionalUrl = url;
        loadTimeout = () -> failLoad(view);
        handler.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
    }

    private void cancelLoadTimeout() {
        if (loadTimeout != null) {
            handler.removeCallbacks(loadTimeout);
            loadTimeout = null;
        }
        provisionalUrl = null;
    }

    private void failLoad(WebView view) {
        if (player != view) return;
        disposePlayer();
        if (!isFinishing() && !isDestroyed()) renderStatus(true);
    }

    private void disposePlayer() {
        WebView view = player;
        player = null;
        pageVisible = false;
        invalidateOnlineDocument();
        cancelLoadTimeout();
        if (backTimeout != null) {
            handler.removeCallbacks(backTimeout);
            backTimeout = null;
        }
        if (exitDialog != null) exitDialog.dismiss();
        if (view == null) return;
        container.removeView(view);
        view.destroy();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (player != null) player.onResume();
        if (socialBrowserPaused) {
            // Allow a browser redirect to reach the callback activity before treating a plain Back as cancellation.
            String attempt = socialAttempt;
            handler.postDelayed(() -> {
                if (attempt.equals(socialAttempt)) completeSocialSignIn("cancelled");
            }, SOCIAL_RETURN_GRACE_MS);
        }
    }

    @Override
    protected void onPause() {
        if (awaitingSocialReturn.get() == this) socialBrowserPaused = true;
        if (player != null) player.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        disposePlayer();
        super.onDestroy();
    }

    private void handlePlayerBack() {
        WebView view = player;
        if (view == null || !pageVisible) {
            finish();
            return;
        }
        if (backTimeout != null || exitDialog != null) return;
        Runnable timeout = () -> finishBackRequest(view, true);
        backTimeout = timeout;
        handler.postDelayed(timeout, BACK_TIMEOUT_MS);
        view.evaluateJavascript(BACK_EVENT, result -> {
            if (backTimeout == timeout) finishBackRequest(view, !"false".equals(result));
        });
    }

    private void finishBackRequest(WebView view, boolean confirmExit) {
        handler.removeCallbacks(backTimeout);
        backTimeout = null;
        if (!confirmExit || view != player || isFinishing() || isDestroyed()) return;
        exitDialog = new AlertDialog.Builder(this)
            .setTitle(R.string.online_player_confirm_title)
            .setMessage(R.string.online_player_confirm_message)
            .setNegativeButton(R.string.online_player_stay, null)
            .setPositiveButton(R.string.online_player_back, (dialog, which) -> finish())
            .create();
        exitDialog.setOnDismissListener(dialog -> exitDialog = null);
        exitDialog.show();
    }

    private void renderStatus(boolean failed) {
        status.removeAllViews();
        status.setVisibility(View.VISIBLE);
        status.setBackgroundColor(getColor(R.color.online_player_canvas));
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.VERTICAL);
        actions.setGravity(Gravity.CENTER);
        int spacing = Math.round(24 * getResources().getDisplayMetrics().density);
        actions.setPadding(spacing, spacing, spacing, spacing);
        status.addView(actions, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER));
        if (!failed) {
            ProgressBar spinner = new ProgressBar(this);
            spinner.setIndeterminateTintList(ColorStateList.valueOf(getColor(R.color.online_player_accent)));
            actions.addView(spinner);
        }
        TextView title = new TextView(this);
        title.setGravity(Gravity.CENTER);
        title.setTextColor(getColor(R.color.online_player_text));
        title.setTextSize(20);
        title.setTypeface(null, Typeface.BOLD);
        ViewCompat.setAccessibilityHeading(title, true);
        title.setText(failed ? R.string.online_player_error : R.string.online_player_loading);
        actions.addView(title);
        if (failed) {
            TextView hint = new TextView(this);
            hint.setGravity(Gravity.CENTER);
            hint.setTextColor(getColor(R.color.online_player_secondary));
            hint.setText(R.string.online_player_retry_hint);
            actions.addView(hint);
            actions.addView(statusButton(R.string.online_player_retry, this::loadPlayer));
        }
        actions.addView(statusButton(R.string.online_player_back, this::finish));
    }

    private Button statusButton(int title, Runnable action) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(title);
        button.setOnClickListener(view -> action.run());
        return button;
    }

    private static String trustedPath(Uri url) {
        try {
            URI parsed = new URI(url.toString());
            String authority = parsed.getRawAuthority();
            if ("https".equalsIgnoreCase(parsed.getScheme())
                && (HOST.equalsIgnoreCase(authority) || (HOST + ":443").equalsIgnoreCase(authority))) {
                return parsed.getRawPath();
            }
        } catch (URISyntaxException ignored) {
            // Reject malformed URLs without attempting to rewrite them.
        }
        return null;
    }

    private static boolean isSocialStart(Uri url) {
        if (!"api-staging.derasarium.com".equalsIgnoreCase(url.getHost())) return false;
        String path = url.getPath();
        if (path == null) return false;
        // The API router also matches case variants and an optional trailing slash.
        if (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        return "/api/auth/social/google/start".equalsIgnoreCase(path) || "/api/auth/social/apple/start".equalsIgnoreCase(path);
    }

    private boolean hasTrustedDocument(WebView view) {
        if (view == null || view != player || !committedOnlineDocument || isFinishing() || isDestroyed()) return false;
        String currentUrl = view.getUrl();
        return currentUrl != null && ONLINE_PATH.equals(trustedPath(Uri.parse(currentUrl)));
    }

    private void invalidateOnlineDocument() {
        committedOnlineDocument = false;
        clearSocialAttempt();
    }

    private void clearSocialAttempt() {
        if (awaitingSocialReturn.get() == this) awaitingSocialReturn.clear();
        socialAttempt = null;
        socialBrowserPaused = false;
    }

    private void startSocialSignIn(WebView view, Uri url) {
        if (socialAttempt != null || !hasTrustedDocument(view)) return;
        String attempt = UUID.randomUUID().toString();
        socialAttempt = attempt;
        // Only a trusted click observed in the main document can authorize the external launch.
        view.evaluateJavascript("window.derasariumSocialNavigation?.consume("
            + JSONObject.quote(url.toString()) + "," + JSONObject.quote(attempt) + ")", confirmed -> {
            if (!attempt.equals(socialAttempt) || !hasTrustedDocument(view)) return;
            if (!"true".equals(confirmed)) {
                clearSocialAttempt();
                return;
            }
            Intent browser = new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE);
            browser.setSelector(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER));
            awaitingSocialReturn = new WeakReference<>(this);
            try {
                startActivity(browser);
            } catch (RuntimeException error) {
                completeSocialSignIn("failed");
            }
        });
    }

    static boolean receiveSocialReturn(String ticket) {
        OnlinePlayerActivity activity = awaitingSocialReturn.get();
        return activity != null && activity.completeSocialSignIn(ticket);
    }

    private boolean completeSocialSignIn(String ticket) {
        String attempt = socialAttempt;
        clearSocialAttempt();
        WebView view = player;
        if (attempt == null || !hasTrustedDocument(view)) return false;
        view.evaluateJavascript("window.derasariumSocialNavigation?.deliver("
            + JSONObject.quote(attempt) + "," + JSONObject.quote(ticket) + ")", null);
        return true;
    }

    private static WebResourceResponse forbiddenNavigation() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", NO_STORE,
            new ByteArrayInputStream(new byte[0]));
    }

    private final class PlayerNavigation extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (view != player) return true;
            Uri url = request.getUrl();
            if (isSocialStart(url)) {
                if (request.isForMainFrame() && "GET".equals(request.getMethod()) && request.hasGesture()
                    && !request.isRedirect() && SOCIAL_START_URL.matcher(url.toString()).matches()) {
                    startSocialSignIn(view, url);
                }
                return true;
            }
            if (!request.isForMainFrame()) {
                return !"https".equalsIgnoreCase(url.getScheme())
                    && !"about:blank".equals(url.toString()) && !"about:srcdoc".equals(url.toString());
            }
            String path = trustedPath(url);
            if (OFFLINE_PATH.equals(path)) finish();
            if (!"GET".equals(request.getMethod()) || !ONLINE_PATH.equals(path)) return true;
            invalidateOnlineDocument();
            return false;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (isSocialStart(request.getUrl())) return forbiddenNavigation();
            if (!request.isForMainFrame()) return null;
            String path = trustedPath(request.getUrl());
            if ("GET".equals(request.getMethod()) && ONLINE_PATH.equals(path)) return null;
            handler.post(() -> {
                if (view != player) return;
                if (OFFLINE_PATH.equals(path) && "GET".equals(request.getMethod())) finish();
                else failLoad(view);
            });
            return forbiddenNavigation();
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (view != player || isFinishing()) return;
            String path = trustedPath(Uri.parse(url));
            if (OFFLINE_PATH.equals(path)) finish();
            else if (!ONLINE_PATH.equals(path)) failLoad(view);
            else watchLoad(view, url);
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            if (view != player || isFinishing()) return;
            if (!ONLINE_PATH.equals(trustedPath(Uri.parse(url)))) {
                failLoad(view);
                return;
            }
            cancelLoadTimeout();
            pageVisible = true;
            committedOnlineDocument = true;
            view.evaluateJavascript(SOCIAL_OBSERVER, null);
            status.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) failLoad(view);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) failLoad(view);
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler ssl, SslError error) {
            ssl.cancel();
            if (view == player && error.getUrl().equals(provisionalUrl)) failLoad(view);
        }

        @Override
        public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler auth, String host, String realm) {
            auth.cancel();
        }

        @Override
        public void onReceivedClientCertRequest(WebView view, ClientCertRequest request) {
            request.cancel();
        }

        @Override
        @RequiresApi(27)
        public void onSafeBrowsingHit(WebView view, WebResourceRequest request, int threat, SafeBrowsingResponse response) {
            response.backToSafety(false);
            if (request.isForMainFrame()) failLoad(view);
        }

        @Override
        @RequiresApi(26)
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            failLoad(view);
            return true;
        }
    }
}
