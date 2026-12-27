package app.xiaocuicheng.assistant;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Window;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CcaBridgePlugin.class);
        super.onCreate(savedInstanceState);
        applySystemBarsTheme(true);
        handleShareIntent(getIntent());
        ProactiveAlarmReceiver.rescheduleAll(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (!CcaBridgePlugin.emitBackPressed()) {
                    moveTaskToBack(true);
                }
            }
        });
    }

    public void applySystemBarsTheme(boolean isLight) {
        Window window = getWindow();
        if (window == null) return;
        window.setStatusBarColor(Color.parseColor(isLight ? "#FFF9F2" : "#120E0A"));
        window.setNavigationBarColor(Color.parseColor(isLight ? "#FFF9F2" : "#120E0A"));
        WindowInsetsControllerCompat controller =
            new WindowInsetsControllerCompat(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(isLight);
        controller.setAppearanceLightNavigationBars(isLight);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action) || type == null || !type.startsWith("text/")) {
            return;
        }
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null || text.trim().isEmpty()) return;
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);

        JSONObject item = new JSONObject();
        try {
            item.put("id", "share-" + System.currentTimeMillis());
            item.put("subject", subject != null ? subject.trim() : "");
            item.put("text", text.trim());
            item.put("timestamp", System.currentTimeMillis());
        } catch (JSONException ignored) {}

        CcaEventStore.addPendingShare(this, item);
        CcaBridgePlugin.emitShareReceived(item);
        intent.setAction(Intent.ACTION_MAIN);
    }
}
