package app.zest.assistant;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Translucent zero-UI trampoline launched from ZestQuickTileService.
 * Finishes immediately so Android collapses the shade cleanly, waits 450ms,
 * captures the underlying screen via CcaAccessibilityService + ML Kit OCR,
 * then brings MainActivity to the foreground with the screenshot attached.
 */
public class QuickCaptureActivity extends Activity {
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final Context appCtx = getApplicationContext();
        final CcaAccessibilityService a11y = CcaAccessibilityService.getInstance();

        if (a11y == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            JSONObject item = new JSONObject();
            try {
                item.put("id", "cap-" + System.currentTimeMillis());
                item.put("dataUrl", "");
                item.put("extractedText", "");
                item.put("timestamp", System.currentTimeMillis());
                item.put("needsAccessibility", true);
            } catch (JSONException ignored) {}
            CcaEventStore.setPendingScreenCapture(appCtx, item);
            launchMain(appCtx);
            finish();
            return;
        }

        // Let notification shade finish collapsing completely before taking screenshot
        MAIN_HANDLER.postDelayed(() -> new Thread(() -> {
            String b64 = a11y.captureScreenshotBase64(1080, 82);
            String ocrText = "";
            if (b64 != null && !b64.isEmpty()) {
                ZestOcrHelper.OcrResult ocr = ZestOcrHelper.recognizeBase64(b64);
                if (ocr.ok) ocrText = ocr.fullText;
            }
            JSONObject item = new JSONObject();
            try {
                item.put("id", "cap-" + System.currentTimeMillis());
                item.put("dataUrl", (b64 != null && !b64.isEmpty()) ? "data:image/jpeg;base64," + b64 : "");
                item.put("extractedText", ocrText);
                item.put("timestamp", System.currentTimeMillis());
                item.put("needsAccessibility", b64 == null || b64.isEmpty());
            } catch (JSONException ignored) {}
            CcaEventStore.setPendingScreenCapture(appCtx, item);
            CcaBridgePlugin.emitScreenCaptureReady(item);
            launchMain(appCtx);
        }, "zest-quick-capture").start(), 460L);

        finish();
        overridePendingTransition(0, 0);
    }

    private static void launchMain(Context ctx) {
        Intent main = new Intent(ctx, MainActivity.class);
        main.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        main.putExtra("zest_quick_capture", true);
        try {
            ctx.startActivity(main);
        } catch (Exception ignored) {}
    }
}
