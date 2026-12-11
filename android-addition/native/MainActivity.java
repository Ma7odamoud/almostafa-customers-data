package com.almostafa.tailoring;

import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LoopbackOAuthPlugin.class);
        registerPlugin(CloudSqlPlugin.class);
        super.onCreate(savedInstanceState);
        hideSystemBars();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().evaluateJavascript(
                        "(function(){ try { return window.__almostafaHandleBack ? window.__almostafaHandleBack() : 'exit'; } catch (e) { return 'exit'; } })()",
                        value -> {
                            if ("\"exit\"".equals(value)) {
                                finish();
                            }
                        }
                    );
                } else {
                    finish();
                }
            }
        });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // after a dialog, the keyboard or coming back to the app, the bars are hidden again
        if (hasFocus) hideSystemBars();
    }

    /**
     * Full screen: the notification bar (top) and the navigation bar (bottom) are hidden while the app
     * is open. A swipe from the edge shows them for a moment, then they hide again.
     */
    private void hideSystemBars() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }
}
