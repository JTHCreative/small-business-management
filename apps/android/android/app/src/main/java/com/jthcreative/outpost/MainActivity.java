package com.jthcreative.outpost;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/** Shows the live app (see capacitor.config.ts) in a full-screen window. */
public class MainActivity extends BridgeActivity {

    /** The opening screen goes away after this long even if the page hasn't appeared. */
    private static final long SPLASH_LIMIT_MS = 5000;

    private boolean pageVisible = false;
    private boolean wasOffline = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        long started = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> !pageVisible && SystemClock.uptimeMillis() - started < SPLASH_LIMIT_MS);

        registerPlugin(OutpostPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (bridge == null) return; // The phone has no usable WebView; Capacitor shows a message.

        WebView page = bridge.getWebView();
        page.setBackgroundColor(ContextCompat.getColor(this, R.color.ground));
        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    pageVisible = true;
                }

                @Override
                public void onPageLoaded(WebView view) {
                    boolean offline = String.valueOf(view.getUrl()).equals(bridge.getErrorUrl());
                    // Back online: "back" shouldn't return to the offline page.
                    if (wasOffline && !offline) view.clearHistory();
                    wasOffline = offline;
                }
            }
        );

        getOnBackPressedDispatcher()
            .addCallback(
                this,
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        // The page first closes whatever is open on top (apps/web/src/lib/android.ts).
                        page.evaluateJavascript(
                            "!!(window.outpostBack && window.outpostBack())",
                            (closedSomething) -> {
                                if ("true".equals(closedSomething)) return;
                                if (page.canGoBack() && !wasOffline) page.goBack();
                                else moveTaskToBack(true);
                            }
                        );
                    }
                }
            );
    }
}
