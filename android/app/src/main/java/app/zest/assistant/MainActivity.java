package app.zest.assistant;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Window;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;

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
        window.setStatusBarColor(Color.parseColor(isLight ? "#F3F4F6" : "#0B0D12"));
        window.setNavigationBarColor(Color.parseColor(isLight ? "#F3F4F6" : "#0B0D12"));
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
        String openTab = intent.getStringExtra("zest_open_tab");
        if ("ledger".equals(openTab)) {
            intent.removeExtra("zest_open_tab");
            CcaBridgePlugin.emitLedgerChanged("open_tab", null);
        } else if ("home".equals(openTab)) {
            String reminderId = intent.getStringExtra("zest_reminder_id");
            intent.removeExtra("zest_open_tab");
            intent.removeExtra("zest_reminder_id");
            CcaEventStore.setPendingOpenTab(this, "home", reminderId);
            CcaBridgePlugin.emitOpenTab("home", reminderId);
        }
        String action = intent.getAction();
        String type = intent.getType();
        if (type == null) return;

        // 1. Text share
        if (Intent.ACTION_SEND.equals(action) && type.startsWith("text/")) {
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
            return;
        }

        // 2. Single or multiple image share
        if ((Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) && type.startsWith("image/")) {
            final ArrayList<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_SEND.equals(action)) {
                Uri single = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (single != null) uris.add(single);
            } else {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) {
                    for (int i = 0; i < Math.min(4, list.size()); i++) {
                        if (list.get(i) != null) uris.add(list.get(i));
                    }
                }
            }
            if (uris.isEmpty()) return;
            final String caption = intent.getStringExtra(Intent.EXTRA_TEXT);
            intent.setAction(Intent.ACTION_MAIN);
            final android.content.Context appCtx = getApplicationContext();
            new Thread(() -> {
                JSONArray attachments = new JSONArray();
                for (int i = 0; i < uris.size(); i++) {
                    JSONObject att = ZestImageHelper.buildImageAttachment(appCtx, uris.get(i), "share-" + (i + 1) + ".jpg", true);
                    if (att != null) attachments.put(att);
                }
                if (attachments.length() == 0) return;
                JSONObject item = new JSONObject();
                try {
                    item.put("id", "share-img-" + System.currentTimeMillis());
                    item.put("subject", "分享的图片");
                    item.put("text", caption != null ? caption.trim() : "");
                    item.put("source", "share_image");
                    item.put("attachments", attachments);
                    item.put("timestamp", System.currentTimeMillis());
                } catch (JSONException ignored) {}
                CcaEventStore.addPendingShare(appCtx, item);
                CcaBridgePlugin.emitShareReceived(item);
            }, "zest-share-img").start();
            return;
        }

        // 3. PDF share or "Open with Zest"
        if ((Intent.ACTION_SEND.equals(action) || Intent.ACTION_VIEW.equals(action)) && "application/pdf".equals(type)) {
            final Uri pdfUri = Intent.ACTION_VIEW.equals(action)
                ? intent.getData()
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (pdfUri == null) return;
            intent.setAction(Intent.ACTION_MAIN);
            final android.content.Context appCtx = getApplicationContext();
            new Thread(() -> {
                String name = ZestImageHelper.queryDisplayName(appCtx, pdfUri, "document.pdf");
                JSONObject pdfRes = ZestPdfExtractor.extractFromUri(appCtx, pdfUri, 25, 18000);
                JSONObject att = new JSONObject();
                try {
                    att.put("id", "att-pdf-" + System.currentTimeMillis());
                    att.put("name", name);
                    att.put("mimeType", "application/pdf");
                    att.put("size", 0);
                    att.put("kind", "file");
                    att.put("extractedText", pdfRes.optString("text", ""));
                    att.put("pageCount", pdfRes.optInt("pageCount", 0));
                    att.put("ocrUsed", pdfRes.optInt("ocrPages", 0) > 0);
                } catch (JSONException ignored) {}
                JSONArray attachments = new JSONArray();
                attachments.put(att);
                JSONObject item = new JSONObject();
                try {
                    item.put("id", "share-pdf-" + System.currentTimeMillis());
                    item.put("subject", name);
                    item.put("text", pdfRes.optBoolean("ok", false) ? "" : ("PDF 解析提示：" + pdfRes.optString("error", "无法读取")));
                    item.put("source", "share_pdf");
                    item.put("attachments", attachments);
                    item.put("timestamp", System.currentTimeMillis());
                } catch (JSONException ignored) {}
                CcaEventStore.addPendingShare(appCtx, item);
                CcaBridgePlugin.emitShareReceived(item);
            }, "zest-share-pdf").start();
        }
    }
}
