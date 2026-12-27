package app.zest.assistant;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * EXIF-aware image loader & JPEG compressor shared by camera capture,
 * Photo Picker / gallery selection, and system ACTION_SEND share intents.
 */
public final class ZestImageHelper {
    public static final int DEFAULT_MAX_DIM = 1440;
    public static final int DEFAULT_QUALITY = 82;

    private ZestImageHelper() {}

    public static String queryDisplayName(Context ctx, Uri uri, String fallback) {
        if (uri == null) return fallback;
        ContentResolver cr = ctx.getContentResolver();
        Cursor c = null;
        try {
            c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.trim().isEmpty()) return name.trim();
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        String last = uri.getLastPathSegment();
        return (last != null && !last.trim().isEmpty()) ? last : fallback;
    }

    public static Bitmap decodeAndNormalize(Context ctx, Uri uri, int maxDim) {
        ContentResolver cr = ctx.getContentResolver();
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream is = cr.openInputStream(uri)) {
            if (is == null) return null;
            BitmapFactory.decodeStream(is, null, bounds);
        } catch (Exception e) {
            return null;
        }
        int srcW = bounds.outWidth;
        int srcH = bounds.outHeight;
        if (srcW <= 0 || srcH <= 0) return null;

        int sampleSize = 1;
        while (Math.max(srcW / sampleSize, srcH / sampleSize) > maxDim * 2) {
            sampleSize *= 2;
        }
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sampleSize;
        Bitmap decoded;
        try (InputStream is = cr.openInputStream(uri)) {
            if (is == null) return null;
            decoded = BitmapFactory.decodeStream(is, null, opts);
        } catch (Exception e) {
            return null;
        }
        if (decoded == null) return null;

        int rot = readExifRotation(cr, uri);
        Bitmap oriented = decoded;
        if (rot != 0) {
            Matrix m = new Matrix();
            m.postRotate(rot);
            Bitmap rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.getWidth(), decoded.getHeight(), m, true);
            if (rotated != decoded) decoded.recycle();
            oriented = rotated;
        }

        int maxSide = Math.max(oriented.getWidth(), oriented.getHeight());
        if (maxSide > maxDim) {
            float scale = (float) maxDim / (float) maxSide;
            int nw = Math.max(1, Math.round(oriented.getWidth() * scale));
            int nh = Math.max(1, Math.round(oriented.getHeight() * scale));
            Bitmap scaled = Bitmap.createScaledBitmap(oriented, nw, nh, true);
            if (scaled != oriented) oriented.recycle();
            return scaled;
        }
        return oriented;
    }

    private static int readExifRotation(ContentResolver cr, Uri uri) {
        try (InputStream is = cr.openInputStream(uri)) {
            if (is == null) return 0;
            ExifInterface exif = new ExifInterface(is);
            int ori = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            switch (ori) {
                case ExifInterface.ORIENTATION_ROTATE_90: return 90;
                case ExifInterface.ORIENTATION_ROTATE_180: return 180;
                case ExifInterface.ORIENTATION_ROTATE_270: return 270;
                default: return 0;
            }
        } catch (Throwable ignored) {
            return 0;
        }
    }

    public static JSONObject buildImageAttachment(Context ctx, Uri uri, String fallbackName, boolean runOcr) {
        Bitmap bmp = decodeAndNormalize(ctx, uri, DEFAULT_MAX_DIM);
        if (bmp == null) return null;
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, DEFAULT_QUALITY, baos);
            byte[] jpeg = baos.toByteArray();
            String b64 = Base64.encodeToString(jpeg, Base64.NO_WRAP);
            String dataUrl = "data:image/jpeg;base64," + b64;
            String name = queryDisplayName(ctx, uri, fallbackName);
            if (!name.toLowerCase().endsWith(".jpg") && !name.toLowerCase().endsWith(".jpeg")) {
                name = name + ".jpg";
            }

            JSONObject att = new JSONObject();
            att.put("id", "att-" + System.currentTimeMillis() + "-" + Math.abs(name.hashCode() % 10000));
            att.put("name", name);
            att.put("mimeType", "image/jpeg");
            att.put("size", jpeg.length);
            att.put("kind", "image");
            att.put("dataUrl", dataUrl);
            att.put("previewUrl", dataUrl);

            if (runOcr) {
                ZestOcrHelper.OcrResult ocr = ZestOcrHelper.recognizeBitmap(bmp);
                if (ocr.ok && !ocr.fullText.isEmpty()) {
                    att.put("extractedText", ocr.fullText);
                    att.put("ocrUsed", true);
                }
            }
            return att;
        } catch (JSONException e) {
            return null;
        } finally {
            if (!bmp.isRecycled()) bmp.recycle();
        }
    }
}
