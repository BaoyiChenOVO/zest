package app.zest.assistant;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.Base64;

import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Offline on-device Chinese OCR helper powered by ML Kit Text Recognition Chinese.
 * Must always be called from a background thread (never main thread).
 */
public final class ZestOcrHelper {
    private static volatile TextRecognizer sRecognizer;
    private static final long OCR_TIMEOUT_MS = 4500L;

    private ZestOcrHelper() {}

    public static final class OcrResult {
        public final boolean ok;
        public final String fullText;
        public final JSONArray blocks;
        public final String error;

        public OcrResult(boolean ok, String fullText, JSONArray blocks, String error) {
            this.ok = ok;
            this.fullText = fullText != null ? fullText : "";
            this.blocks = blocks != null ? blocks : new JSONArray();
            this.error = error;
        }

        public JSONObject toJson() {
            JSONObject j = new JSONObject();
            try {
                j.put("ok", ok);
                j.put("text", fullText);
                j.put("blocks", blocks);
                if (error != null) j.put("error", error);
            } catch (JSONException ignored) {}
            return j;
        }
    }

    private static TextRecognizer getRecognizer() {
        if (sRecognizer == null) {
            synchronized (ZestOcrHelper.class) {
                if (sRecognizer == null) {
                    sRecognizer = TextRecognition.getClient(
                        new ChineseTextRecognizerOptions.Builder().build()
                    );
                }
            }
        }
        return sRecognizer;
    }

    public static OcrResult recognizeBitmap(Bitmap bitmap) {
        if (bitmap == null || bitmap.isRecycled()) {
            return new OcrResult(false, "", new JSONArray(), "无效图片");
        }
        int w = Math.max(1, bitmap.getWidth());
        int h = Math.max(1, bitmap.getHeight());
        try {
            InputImage image = InputImage.fromBitmap(bitmap, 0);
            Text result = Tasks.await(
                getRecognizer().process(image),
                OCR_TIMEOUT_MS,
                TimeUnit.MILLISECONDS
            );
            StringBuilder full = new StringBuilder();
            JSONArray blocksArr = new JSONArray();
            List<Text.TextBlock> textBlocks = result.getTextBlocks();
            for (Text.TextBlock block : textBlocks) {
                String bText = block.getText() != null ? block.getText().trim() : "";
                if (bText.isEmpty()) continue;
                if (full.length() > 0) full.append('\n');
                full.append(bText);

                for (Text.Line line : block.getLines()) {
                    String lText = line.getText() != null ? line.getText().trim() : "";
                    Rect box = line.getBoundingBox();
                    if (lText.isEmpty() || box == null) continue;
                    int x1 = clampNorm((box.left * 1000f) / w);
                    int y1 = clampNorm((box.top * 1000f) / h);
                    int x2 = clampNorm((box.right * 1000f) / w);
                    int y2 = clampNorm((box.bottom * 1000f) / h);
                    if (x2 <= x1 || y2 <= y1) continue;
                    JSONObject node = new JSONObject();
                    try {
                        node.put("text", lText.length() > 36 ? lText.substring(0, 36) : lText);
                        node.put("x1", x1);
                        node.put("y1", y1);
                        node.put("x2", x2);
                        node.put("y2", y2);
                        node.put("cx", (x1 + x2) / 2);
                        node.put("cy", (y1 + y2) / 2);
                        node.put("source", "ocr");
                        node.put("clickable", true);
                        blocksArr.put(node);
                    } catch (JSONException ignored) {}
                }
            }
            return new OcrResult(true, full.toString().trim(), blocksArr, null);
        } catch (Throwable t) {
            return new OcrResult(false, "", new JSONArray(),
                t.getMessage() != null ? t.getMessage() : "OCR 识别超时或失败");
        }
    }

    public static OcrResult recognizeBase64(String rawBase64OrDataUrl) {
        if (rawBase64OrDataUrl == null || rawBase64OrDataUrl.trim().isEmpty()) {
            return new OcrResult(false, "", new JSONArray(), "图片数据为空");
        }
        String b64 = rawBase64OrDataUrl.trim();
        int comma = b64.indexOf(',');
        if (b64.startsWith("data:") && comma > 0) {
            b64 = b64.substring(comma + 1);
        }
        Bitmap bmp = null;
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bmp == null) {
                return new OcrResult(false, "", new JSONArray(), "图片解码失败");
            }
            return recognizeBitmap(bmp);
        } catch (Throwable t) {
            return new OcrResult(false, "", new JSONArray(),
                t.getMessage() != null ? t.getMessage() : "图片解码异常");
        } finally {
            if (bmp != null && !bmp.isRecycled()) bmp.recycle();
        }
    }

    /**
     * Fuse OCR text lines into an existing Accessibility uiNodes array without duplicating overlapping nodes.
     */
    public static int mergeOcrIntoUiNodes(JSONArray uiNodes, JSONArray ocrBlocks, int maxTotalNodes) {
        if (uiNodes == null || ocrBlocks == null || ocrBlocks.length() == 0) return 0;
        int added = 0;
        for (int i = 0; i < ocrBlocks.length() && uiNodes.length() < maxTotalNodes; i++) {
            JSONObject ob = ocrBlocks.optJSONObject(i);
            if (ob == null) continue;
            String oText = ob.optString("text", "").trim();
            if (oText.isEmpty() || oText.length() > 32) continue;
            int ocx = ob.optInt("cx", 0);
            int ocy = ob.optInt("cy", 0);
            if (ocy < 35) continue; // ignore status bar text

            boolean duplicated = false;
            for (int j = 0; j < uiNodes.length(); j++) {
                JSONObject ex = uiNodes.optJSONObject(j);
                if (ex == null) continue;
                int ecx = ex.optInt("cx", -999);
                int ecy = ex.optInt("cy", -999);
                String eText = ex.optString("text", "");
                if (Math.abs(ecx - ocx) < 28 && Math.abs(ecy - ocy) < 24) {
                    if (!eText.isEmpty() || Math.abs(ecx - ocx) < 16 && Math.abs(ecy - ocy) < 14) {
                        duplicated = true;
                        break;
                    }
                }
                if (!eText.isEmpty() && eText.equalsIgnoreCase(oText)
                    && Math.abs(ecx - ocx) < 80 && Math.abs(ecy - ocy) < 50) {
                    duplicated = true;
                    break;
                }
            }
            if (duplicated) continue;
            try {
                int newIdx = uiNodes.length() + 1;
                JSONObject merged = new JSONObject();
                merged.put("id", newIdx);
                merged.put("text", oText);
                merged.put("desc", "");
                merged.put("x1", ob.optInt("x1"));
                merged.put("y1", ob.optInt("y1"));
                merged.put("x2", ob.optInt("x2"));
                merged.put("y2", ob.optInt("y2"));
                merged.put("cx", ocx);
                merged.put("cy", ocy);
                merged.put("clickable", true);
                merged.put("source", "ocr");
                uiNodes.put(merged);
                added++;
            } catch (JSONException ignored) {}
        }
        return added;
    }

    private static int clampNorm(float v) {
        return Math.max(0, Math.min(1000, Math.round(v)));
    }
}
