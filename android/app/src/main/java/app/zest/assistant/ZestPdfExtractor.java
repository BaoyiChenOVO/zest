package app.zest.assistant;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;

import com.tom_roush.pdfbox.android.PDFBoxResourceLoader;
import com.tom_roush.pdfbox.pdmodel.PDDocument;
import com.tom_roush.pdfbox.text.PDFTextStripper;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * Native PDF text extractor using PDFBox-Android with automatic
 * PdfRenderer + ML Kit Chinese OCR fallback for scanned/image-only pages.
 */
public final class ZestPdfExtractor {
    private static volatile boolean sInited = false;
    private static final int DEFAULT_MAX_PAGES = 25;
    private static final int DEFAULT_MAX_CHARS = 18000;
    private static final int MAX_OCR_PAGES = 8;
    private static final int SCANNED_PAGE_MIN_CHARS = 20;

    private ZestPdfExtractor() {}

    private static void ensureInit(Context ctx) {
        if (!sInited) {
            synchronized (ZestPdfExtractor.class) {
                if (!sInited) {
                    PDFBoxResourceLoader.init(ctx.getApplicationContext());
                    sInited = true;
                }
            }
        }
    }

    public static JSONObject extractFromUri(Context ctx, Uri uri, int maxPages, int maxChars) {
        File tmp = null;
        try {
            tmp = new File(ctx.getCacheDir(), "pdf_tmp_" + System.currentTimeMillis() + ".pdf");
            try (InputStream is = ctx.getContentResolver().openInputStream(uri);
                 FileOutputStream fos = new FileOutputStream(tmp)) {
                if (is == null) return errorJson("无法打开 PDF 文件");
                byte[] buf = new byte[16 * 1024];
                int n;
                long total = 0;
                long limitBytes = 25L * 1024 * 1024;
                while ((n = is.read(buf)) != -1) {
                    total += n;
                    if (total > limitBytes) return errorJson("PDF 文件超过 25MB 限制");
                    fos.write(buf, 0, n);
                }
            }
            return extractFromFile(ctx, tmp, maxPages, maxChars);
        } catch (Throwable t) {
            return errorJson(t.getMessage() != null ? t.getMessage() : "PDF 读取失败");
        } finally {
            if (tmp != null && tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }
    }

    public static JSONObject extractFromBase64(Context ctx, String rawBase64OrDataUrl, int maxPages, int maxChars) {
        File tmp = null;
        try {
            String b64 = rawBase64OrDataUrl != null ? rawBase64OrDataUrl.trim() : "";
            int comma = b64.indexOf(',');
            if (b64.startsWith("data:") && comma > 0) b64 = b64.substring(comma + 1);
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            tmp = new File(ctx.getCacheDir(), "pdf_b64_" + System.currentTimeMillis() + ".pdf");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(bytes);
            }
            return extractFromFile(ctx, tmp, maxPages, maxChars);
        } catch (Throwable t) {
            return errorJson(t.getMessage() != null ? t.getMessage() : "PDF 解码失败");
        } finally {
            if (tmp != null && tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }
    }

    public static JSONObject extractFromFile(Context ctx, File pdfFile, int maxPages, int maxChars) {
        int pageLimit = maxPages > 0 ? Math.min(60, maxPages) : DEFAULT_MAX_PAGES;
        int charLimit = maxChars > 0 ? Math.min(40000, maxChars) : DEFAULT_MAX_CHARS;

        PDDocument doc = null;
        PdfRenderer renderer = null;
        ParcelFileDescriptor pfd = null;
        int totalPages = 0;
        int extractedPages = 0;
        int ocrPages = 0;
        boolean truncated = false;
        String title = "";
        StringBuilder sb = new StringBuilder();

        try {
            ensureInit(ctx);
            doc = PDDocument.load(pdfFile);
            totalPages = doc.getNumberOfPages();
            if (doc.getDocumentInformation() != null && doc.getDocumentInformation().getTitle() != null) {
                title = doc.getDocumentInformation().getTitle().trim();
            }

            PDFTextStripper stripper = new PDFTextStripper();
            int pagesToRead = Math.min(totalPages, pageLimit);

            for (int pageNum = 1; pageNum <= pagesToRead; pageNum++) {
                stripper.setStartPage(pageNum);
                stripper.setEndPage(pageNum);
                String pageText = stripper.getText(doc);
                if (pageText == null) pageText = "";
                String compact = pageText.replaceAll("\\s+", "");

                // Automatic scanned-page OCR fallback
                if (compact.length() < SCANNED_PAGE_MIN_CHARS && ocrPages < MAX_OCR_PAGES) {
                    try {
                        if (renderer == null) {
                            pfd = ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY);
                            renderer = new PdfRenderer(pfd);
                        }
                        if (pageNum - 1 < renderer.getPageCount()) {
                            PdfRenderer.Page rPage = renderer.openPage(pageNum - 1);
                            try {
                                int rw = Math.max(1, rPage.getWidth());
                                int rh = Math.max(1, rPage.getHeight());
                                int targetW = Math.min(1440, Math.max(960, rw * 2));
                                int targetH = Math.max(1, Math.round((rh * (float) targetW) / rw));
                                Bitmap bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888);
                                try {
                                    Canvas c = new Canvas(bmp);
                                    c.drawColor(Color.WHITE);
                                    rPage.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                                    ZestOcrHelper.OcrResult ocr = ZestOcrHelper.recognizeBitmap(bmp);
                                    if (ocr.ok && !ocr.fullText.isEmpty()) {
                                        pageText = ocr.fullText;
                                        ocrPages++;
                                    }
                                } finally {
                                    bmp.recycle();
                                }
                            } finally {
                                rPage.close();
                            }
                        }
                    } catch (Throwable ignored) {}
                }

                String cleaned = pageText.replaceAll("[ \\t]+", " ").replaceAll("\\n{3,}", "\n\n").trim();
                if (!cleaned.isEmpty()) {
                    if (sb.length() > 0) sb.append("\n\n");
                    sb.append("--- 第 ").append(pageNum).append(" 页 ---\n").append(cleaned);
                }
                extractedPages = pageNum;

                if (sb.length() >= charLimit) {
                    truncated = true;
                    break;
                }
            }

            if (totalPages > extractedPages) {
                truncated = true;
            }
            String finalText = sb.toString();
            if (finalText.length() > charLimit) {
                finalText = finalText.substring(0, charLimit);
                truncated = true;
            }
            if (truncated) {
                finalText += "\n\n…（共 " + totalPages + " 页，已提取前 " + extractedPages + " 页内容）";
            }

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("title", title);
            out.put("pageCount", totalPages);
            out.put("extractedPages", extractedPages);
            out.put("ocrPages", ocrPages);
            out.put("truncated", truncated);
            out.put("text", finalText);
            return out;
        } catch (Throwable t) {
            return errorJson(t.getMessage() != null ? t.getMessage() : "PDF 解析失败（可能已加密或损坏）");
        } finally {
            if (renderer != null) {
                try { renderer.close(); } catch (Exception ignored) {}
            }
            if (pfd != null) {
                try { pfd.close(); } catch (Exception ignored) {}
            }
            if (doc != null) {
                try { doc.close(); } catch (Exception ignored) {}
            }
        }
    }

    private static JSONObject errorJson(String message) {
        JSONObject j = new JSONObject();
        try {
            j.put("ok", false);
            j.put("text", "");
            j.put("error", message);
        } catch (JSONException ignored) {}
        return j;
    }
}
