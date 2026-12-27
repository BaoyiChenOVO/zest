package app.xiaocuicheng.assistant;

import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Lightweight floating status pill + full-screen anti-accidental-touch shield drawn via
 * TYPE_ACCESSIBILITY_OVERLAY (no SYSTEM_ALERT_WINDOW permission required when the
 * AccessibilityService is active).
 */
public class CcaAgentOverlay {
    private final Context ctx;
    private final WindowManager windowManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private View touchShieldView;
    private WindowManager.LayoutParams shieldLp;
    private boolean shieldAttached = false;

    private LinearLayout rootView;
    private WindowManager.LayoutParams pillLp;
    private View dotView;
    private TextView statusView;
    private TextView actionButton;
    private Runnable autoDismissRunnable;
    private Runnable restoreStatusRunnable;
    private String lastRunningStatus = "小脆橙代操作中…";
    private boolean attached = false;
    private boolean runningMode = false;
    private boolean shieldDesired = false;

    public CcaAgentOverlay(Context ctx) {
        this.ctx = ctx;
        this.windowManager = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            ctx.getResources().getDisplayMetrics()
        ));
    }

    private void cancelAutoDismiss() {
        if (autoDismissRunnable != null) {
            mainHandler.removeCallbacks(autoDismissRunnable);
            autoDismissRunnable = null;
        }
    }

    private void cancelRestoreStatus() {
        if (restoreStatusRunnable != null) {
            mainHandler.removeCallbacks(restoreStatusRunnable);
            restoreStatusRunnable = null;
        }
    }

    private void ensureShieldLocked() {
        if (touchShieldView != null) return;
        View shield = new View(ctx);
        GradientDrawable frame = new GradientDrawable();
        frame.setColor(Color.parseColor("#08000000"));
        frame.setStroke(dp(2), Color.parseColor("#664DA3FF"));
        shield.setBackground(frame);
        shield.setOnClickListener(v -> {
            if (statusView == null) return;
            cancelRestoreStatus();
            statusView.setText("防误触中 · 点「我要接管」手动操作");
            restoreStatusRunnable = () -> {
                if (statusView != null && attached && shieldAttached) {
                    statusView.setText(lastRunningStatus);
                }
            };
            mainHandler.postDelayed(restoreStatusRunnable, 1800L);
        });
        touchShieldView = shield;
    }

    private void ensureViewsLocked() {
        if (rootView != null) return;

        LinearLayout container = new LinearLayout(ctx);
        container.setOrientation(LinearLayout.HORIZONTAL);
        container.setGravity(Gravity.CENTER_VERTICAL);
        container.setPadding(dp(14), dp(8), dp(10), dp(8));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            container.setElevation(dp(8));
        }

        View dot = new View(ctx);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(8), dp(8));
        dotLp.setMarginEnd(dp(8));
        container.addView(dot, dotLp);

        TextView tv = new TextView(ctx);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        tv.setSingleLine(true);
        tv.setEllipsize(TextUtils.TruncateAt.END);
        tv.setMaxWidth(dp(190));
        LinearLayout.LayoutParams tvLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tvLp.setMarginEnd(dp(10));
        container.addView(tv, tvLp);

        TextView btn = new TextView(ctx);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        btn.setPadding(dp(10), dp(4), dp(10), dp(4));
        btn.setSingleLine(true);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setCornerRadius(dp(999));
        btnBg.setColor(Color.parseColor("#55FFFFFF"));
        btn.setBackground(btnBg);
        container.addView(btn);

        rootView = container;
        dotView = dot;
        statusView = tv;
        actionButton = btn;
    }

    private void applyStyleLocked(int bgColor, int dotColor) {
        if (rootView == null) return;
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(999));
        bg.setColor(bgColor);
        rootView.setBackground(bg);

        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(dotColor);
        dotView.setBackground(dotBg);
    }

    private void detachShieldLocked() {
        if (shieldAttached && windowManager != null && touchShieldView != null) {
            try {
                windowManager.removeView(touchShieldView);
            } catch (Exception ignored) {}
        }
        shieldAttached = false;
    }

    private void attachIfNeededLocked(boolean withShield) {
        if (windowManager == null || rootView == null) return;
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1
            ? WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
            : WindowManager.LayoutParams.TYPE_SYSTEM_ALERT;

        if (withShield) {
            ensureShieldLocked();
            if (!shieldAttached) {
                shieldLp = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT,
                    type,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                    PixelFormat.TRANSLUCENT
                );
                shieldLp.gravity = Gravity.TOP | Gravity.START;
                try {
                    windowManager.addView(touchShieldView, shieldLp);
                    shieldAttached = true;
                } catch (Exception ignored) {
                    shieldAttached = false;
                }
            }
            // If pill was already attached before shield, re-attach so pill stays above the shield
            if (attached) {
                try {
                    windowManager.removeView(rootView);
                } catch (Exception ignored) {}
                attached = false;
            }
        } else {
            detachShieldLocked();
        }

        if (!attached) {
            int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;

            pillLp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                type,
                flags,
                PixelFormat.TRANSLUCENT
            );
            pillLp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            pillLp.y = dp(40);

            try {
                windowManager.addView(rootView, pillLp);
                attached = true;
            } catch (Exception ignored) {
                attached = false;
            }
        }
    }

    public void showRunning(String text, Runnable onStopClick) {
        showRunning(text, onStopClick, true);
    }

    public void showRunning(String text, Runnable onStopClick, boolean enableShield) {
        mainHandler.post(() -> {
            cancelAutoDismiss();
            cancelRestoreStatus();
            ensureViewsLocked();
            runningMode = true;
            shieldDesired = enableShield;
            lastRunningStatus = text != null && !text.isEmpty() ? text : "小脆橙代操作中…";
            applyStyleLocked(Color.parseColor("#E6161B22"), Color.parseColor("#4DA3FF"));
            statusView.setText(lastRunningStatus);
            actionButton.setText("我要接管");
            actionButton.setOnClickListener(v -> {
                if (onStopClick != null) onStopClick.run();
            });
            rootView.setVisibility(View.VISIBLE);
            attachIfNeededLocked(enableShield);
            if (touchShieldView != null && shieldAttached) {
                touchShieldView.setVisibility(View.VISIBLE);
            }
        });
    }

    public void setShieldEnabled(boolean enabled) {
        mainHandler.post(() -> {
            shieldDesired = enabled;
            if (!runningMode) return;
            if (enabled) {
                attachIfNeededLocked(true);
                if (touchShieldView != null && shieldAttached) {
                    touchShieldView.setVisibility(View.VISIBLE);
                }
            } else {
                detachShieldLocked();
            }
        });
    }

    public void updateStatus(String text) {
        mainHandler.post(() -> {
            if (statusView == null || !attached) return;
            cancelRestoreStatus();
            lastRunningStatus = text != null && !text.isEmpty() ? text : "正在操作…";
            statusView.setText(lastRunningStatus);
        });
    }

    public void showHandoff(String text, boolean isSuccess) {
        mainHandler.post(() -> {
            cancelAutoDismiss();
            cancelRestoreStatus();
            runningMode = false;
            shieldDesired = false;
            ensureViewsLocked();
            int bgColor = isSuccess ? Color.parseColor("#F0166534") : Color.parseColor("#F092400E");
            int dotColor = isSuccess ? Color.parseColor("#86EFAC") : Color.parseColor("#FDE68A");
            applyStyleLocked(bgColor, dotColor);
            statusView.setText(text != null && !text.isEmpty()
                ? text
                : (isSuccess ? "已到付款页，请亲自付款" : "需要你确认一下"));
            actionButton.setText("知道了");
            actionButton.setOnClickListener(v -> dismissNow());
            rootView.setVisibility(View.VISIBLE);
            attachIfNeededLocked(false);

            autoDismissRunnable = this::dismissNow;
            mainHandler.postDelayed(autoDismissRunnable, 12_000L);
        });
    }

    public void setVisible(boolean visible) {
        mainHandler.post(() -> {
            if (rootView != null && attached) {
                rootView.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
            }
            if (touchShieldView != null && shieldAttached) {
                touchShieldView.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
            }
        });
    }

    public void setVisibleBlocking(boolean visible) {
        CountDownLatch latch = new CountDownLatch(1);
        mainHandler.post(() -> {
            try {
                if (rootView != null && attached) {
                    rootView.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
                }
                if (touchShieldView != null && shieldAttached) {
                    touchShieldView.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
                }
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(150, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public void setPassthroughBlocking(boolean passthrough) {
        setPassthroughBlocking(passthrough, false);
    }

    public void setPassthroughBlocking(boolean passthrough, boolean alsoDetachPill) {
        if (!passthrough) {
            // Let ACTION_UP finish being delivered to the target app before re-attaching the shield
            try {
                Thread.sleep(40);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        CountDownLatch latch = new CountDownLatch(1);
        mainHandler.post(() -> {
            try {
                if (windowManager == null) return;
                if (passthrough) {
                    // Physically detach shield so SurfaceFlinger/InputFlinger & tapjacking see zero overlay
                    detachShieldLocked();
                    if (alsoDetachPill && attached && rootView != null) {
                        try {
                            windowManager.removeView(rootView);
                        } catch (Exception ignored) {}
                        attached = false;
                    } else if (attached && rootView != null && pillLp != null) {
                        pillLp.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                        try {
                            windowManager.updateViewLayout(rootView, pillLp);
                        } catch (Exception ignored) {}
                    }
                } else {
                    if (!runningMode) return;
                    if (attached && rootView != null && pillLp != null) {
                        pillLp.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                        try {
                            windowManager.updateViewLayout(rootView, pillLp);
                        } catch (Exception ignored) {}
                    }
                    attachIfNeededLocked(shieldDesired);
                    if (shieldAttached && touchShieldView != null) {
                        touchShieldView.setVisibility(View.VISIBLE);
                    }
                    if (attached && rootView != null) {
                        rootView.setVisibility(View.VISIBLE);
                    }
                }
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(300, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (passthrough) {
            // Wait for SurfaceFlinger/InputFlinger to commit window removal before dispatchGesture fires
            try {
                Thread.sleep(55);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private void dismissNow() {
        cancelAutoDismiss();
        cancelRestoreStatus();
        runningMode = false;
        shieldDesired = false;
        detachShieldLocked();
        if (attached && windowManager != null && rootView != null) {
            try {
                windowManager.removeView(rootView);
            } catch (Exception ignored) {}
        }
        attached = false;
    }

    public void dismiss() {
        mainHandler.post(this::dismissNow);
    }
}
