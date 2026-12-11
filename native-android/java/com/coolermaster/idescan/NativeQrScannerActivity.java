package com.coolermaster.idescan;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.Image;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Size;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.MeteringPoint;
import androidx.camera.core.Preview;
import androidx.camera.core.ZoomState;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.ZoomSuggestionOptions;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.lang.ref.WeakReference;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Màn hình quét QR CCCD gốc Android dùng CameraX + Google ML Kit Barcode (đóng gói ngoại tuyến)
 * có hỗ trợ Auto-Zoom tự động phóng to khi mã QR nhỏ/xa, đèn flash, chạm lấy nét và quét liên tục.
 */
public class NativeQrScannerActivity extends AppCompatActivity {

    public static final String EXTRA_CONTINUOUS = "continuous";
    public static final String EXTRA_RESULT_TEXT = "qr_text";
    public static final String EXTRA_SWITCH_TO_NFC = "switch_to_nfc";
    private static final int REQ_CAMERA = 1001;

    private static WeakReference<NativeQrScannerActivity> activeInstance = new WeakReference<>(null);

    private PreviewView previewView;
    private View scanBox;
    private TextView toastText;
    private Button btnTorch;
    private Button btnContinuous;
    private LinearLayout zoomBar;

    private ProcessCameraProvider cameraProvider;
    private Camera camera;
    private BarcodeScanner barcodeScanner;
    private ExecutorService analysisExecutor;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private boolean continuousMode = true;
    private boolean torchOn = false;
    private boolean userPinnedZoom = false;
    private float minZoom = 1.0f;
    private float maxZoom = 4.0f;
    private String lastText = "";
    private long lastTime = 0L;
    private boolean finishedSingle = false;

    private final Runnable hideToastTask = () -> {
        if (toastText != null) toastText.setVisibility(View.INVISIBLE);
    };
    private final Runnable resetBoxTask = () -> setBoxBorder(0xCCFFFFFF, 0x00000000);

    public static void dispatchFeedback(String state, String message) {
        NativeQrScannerActivity act = activeInstance.get();
        if (act != null && !act.isFinishing()) {
            act.runOnUiThread(() -> act.showFeedback(state, message));
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = new WeakReference<>(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        continuousMode = getIntent().getBooleanExtra(EXTRA_CONTINUOUS, true);
        analysisExecutor = Executors.newSingleThreadExecutor();

        buildUi();

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera();
        } else {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        mainHandler.removeCallbacksAndMessages(null);
        if (activeInstance.get() == this) activeInstance = new WeakReference<>(null);
        if (barcodeScanner != null) {
            try { barcodeScanner.close(); } catch (Exception ignored) {}
        }
        if (cameraProvider != null) {
            try { cameraProvider.unbindAll(); } catch (Exception ignored) {}
        }
        if (analysisExecutor != null) {
            analysisExecutor.shutdown();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startCamera();
            } else {
                Intent res = new Intent();
                res.putExtra("error", "Chưa cấp quyền Camera.");
                setResult(RESULT_CANCELED, res);
                finish();
            }
        }
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private GradientDrawable pillBg(int fillColor, int strokeColor, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fillColor);
        gd.setCornerRadius(dp(radiusDp));
        if (strokeColor != 0) gd.setStroke(dp(1), strokeColor);
        return gd;
    }

    private Button makeChip(String text, int bgColor, int strokeColor, int textColor) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(textColor);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        b.setPadding(dp(14), dp(8), dp(14), dp(8));
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setBackground(pillBg(bgColor, strokeColor, 99));
        return b;
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        // 1. Camera PreviewView
        previewView = new PreviewView(this);
        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        root.addView(previewView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Chạm màn hình camera để lấy nét lại tại điểm chạm
        previewView.setOnTouchListener((v, event) -> {
            if (event.getAction() == MotionEvent.ACTION_UP && camera != null) {
                MeteringPoint point = previewView.getMeteringPointFactory().createPoint(event.getX(), event.getY());
                FocusMeteringAction action = new FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF | FocusMeteringAction.FLAG_AE)
                        .setAutoCancelDuration(3, TimeUnit.SECONDS)
                        .build();
                camera.getCameraControl().startFocusAndMetering(action);
            }
            return true;
        });

        // 2. Lớp HUD điều khiển
        LinearLayout hud = new LinearLayout(this);
        hud.setOrientation(LinearLayout.VERTICAL);
        hud.setPadding(dp(14), dp(42), dp(14), dp(26));
        root.addView(hud, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Thanh trên: Đóng | Đèn flash | Liên tục
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);

        Button btnClose = makeChip("✕ Đóng", 0xAA0F172A, 0x55FFFFFF, Color.WHITE);
        btnClose.setOnClickListener(v -> finish());
        topBar.addView(btnClose);

        View spacer = new View(this);
        topBar.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        btnTorch = makeChip("Đèn flash", 0xAA0F172A, 0x55FFFFFF, Color.WHITE);
        btnTorch.setVisibility(View.GONE);
        btnTorch.setOnClickListener(v -> toggleTorch());
        LinearLayout.LayoutParams lpTorch = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpTorch.rightMargin = dp(8);
        topBar.addView(btnTorch, lpTorch);

        btnContinuous = makeChip(
                continuousMode ? "Liên tục: Bật" : "Liên tục: Tắt",
                continuousMode ? 0xDD188038 : 0xAA0F172A,
                continuousMode ? 0xFF6EE7B7 : 0x55FFFFFF,
                Color.WHITE
        );
        btnContinuous.setOnClickListener(v -> {
            continuousMode = !continuousMode;
            btnContinuous.setText(continuousMode ? "Liên tục: Bật" : "Liên tục: Tắt");
            btnContinuous.setBackground(pillBg(
                    continuousMode ? 0xDD188038 : 0xAA0F172A,
                    continuousMode ? 0xFF6EE7B7 : 0x55FFFFFF,
                    99));
        });
        topBar.addView(btnContinuous);
        hud.addView(topBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Phần giữa: Khung ngắm QR + Hướng dẫn + Toast kết quả
        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);

        int boxPx = dp(250);
        scanBox = new View(this);
        setBoxBorder(0xCCFFFFFF, 0x00000000);
        center.addView(scanBox, new LinearLayout.LayoutParams(boxPx, boxPx));

        TextView hint = new TextView(this);
        hint.setText("Đưa mã QR trên thẻ CCCD vào khung\n(Tự động zoom khi mã nhỏ · Chạm màn hình để lấy nét)");
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(dp(14), dp(8), dp(14), dp(8));
        hint.setBackground(pillBg(0xAA0F172A, 0x33FFFFFF, 16));
        LinearLayout.LayoutParams lpHint = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpHint.topMargin = dp(14);
        center.addView(hint, lpHint);

        toastText = new TextView(this);
        toastText.setTextColor(Color.WHITE);
        toastText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        toastText.setGravity(Gravity.CENTER);
        toastText.setPadding(dp(16), dp(9), dp(16), dp(9));
        toastText.setVisibility(View.INVISIBLE);
        LinearLayout.LayoutParams lpToast = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpToast.topMargin = dp(10);
        center.addView(toastText, lpToast);

        hud.addView(center, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Thanh Zoom nhanh: Auto | 1x | 2x | 3x
        zoomBar = new LinearLayout(this);
        zoomBar.setOrientation(LinearLayout.HORIZONTAL);
        zoomBar.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lpZoom = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpZoom.bottomMargin = dp(12);
        hud.addView(zoomBar, lpZoom);

        // Nút chuyển nhanh sang Scan NFC khi thiết bị có cảm biến NFC
        if (android.nfc.NfcAdapter.getDefaultAdapter(this) != null) {
            Button btnSwitchNfc = makeChip("Scan NFC", 0xEE0065CA, 0x9993C5FD, Color.WHITE);
            btnSwitchNfc.setPadding(dp(16), dp(12), dp(16), dp(12));
            btnSwitchNfc.setOnClickListener(v -> {
                Intent res = new Intent();
                res.putExtra(EXTRA_SWITCH_TO_NFC, true);
                setResult(RESULT_OK, res);
                finish();
            });
            hud.addView(btnSwitchNfc, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }

        setContentView(root);
    }

    private void setBoxBorder(int strokeColor, int fillColor) {
        if (scanBox == null) return;
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fillColor);
        gd.setCornerRadius(dp(18));
        gd.setStroke(dp(3), strokeColor);
        scanBox.setBackground(gd);
    }

    private void showFeedback(String state, String message) {
        if (toastText == null) return;
        int bg = 0xEE0F172A;
        int border = 0xCCFFFFFF;
        int fill = 0x00000000;
        if ("ok".equals(state)) {
            bg = 0xEE188038;
            border = 0xFF4ADE80;
            fill = 0x334ADE80;
        } else if ("dup".equals(state)) {
            bg = 0xEEB06000;
            border = 0xFFFBBF24;
            fill = 0x33FBBF24;
        } else if ("err".equals(state)) {
            bg = 0xEED93025;
            border = 0xFFF87171;
            fill = 0x33F87171;
        }
        setBoxBorder(border, fill);
        toastText.setText(message);
        toastText.setBackground(pillBg(bg, 0, 12));
        toastText.setVisibility(View.VISIBLE);

        mainHandler.removeCallbacks(hideToastTask);
        mainHandler.removeCallbacks(resetBoxTask);
        mainHandler.postDelayed(resetBoxTask, 550);
        mainHandler.postDelayed(hideToastTask, 2600);
    }

    private void toggleTorch() {
        if (camera == null || !camera.getCameraInfo().hasFlashUnit()) return;
        torchOn = !torchOn;
        camera.getCameraControl().enableTorch(torchOn);
        btnTorch.setText(torchOn ? "Đèn: Bật" : "Đèn flash");
        btnTorch.setTextColor(torchOn ? 0xFF111827 : Color.WHITE);
        btnTorch.setBackground(pillBg(
                torchOn ? 0xFFF59E0B : 0xAA0F172A,
                torchOn ? 0xFFFDE68A : 0x55FFFFFF,
                99));
    }

    private void setupZoomButtons() {
        zoomBar.removeAllViews();
        addZoomPill("Auto", -1f);
        float[] presets = { 1.0f, 1.5f, 2.0f, 3.0f };
        for (float z : presets) {
            if (z >= minZoom - 0.05f && z <= maxZoom + 0.05f) {
                String label = (z == (int) z) ? ((int) z + "×") : (z + "×");
                addZoomPill(label, z);
            }
        }
        highlightZoomTag(-1f);
    }

    private void addZoomPill(String label, float value) {
        Button b = makeChip(label, 0xAA0F172A, 0x55FFFFFF, Color.WHITE);
        b.setTag(value);
        b.setOnClickListener(v -> {
            if (camera == null) return;
            if (value < 0f) {
                userPinnedZoom = false;
                camera.getCameraControl().setZoomRatio(Math.min(maxZoom, Math.max(minZoom, 1.5f)));
            } else {
                userPinnedZoom = true;
                camera.getCameraControl().setZoomRatio(Math.min(maxZoom, Math.max(minZoom, value)));
            }
            highlightZoomTag(value);
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.leftMargin = dp(4);
        lp.rightMargin = dp(4);
        zoomBar.addView(b, lp);
    }

    private void highlightZoomTag(float activeTag) {
        for (int i = 0; i < zoomBar.getChildCount(); i++) {
            View child = zoomBar.getChildAt(i);
            if (!(child instanceof Button)) continue;
            Button b = (Button) child;
            float tag = (Float) b.getTag();
            boolean active = Math.abs(tag - activeTag) < 0.01f;
            b.setTextColor(active ? 0xFF0F172A : Color.WHITE);
            b.setBackground(pillBg(
                    active ? Color.WHITE : 0xAA0F172A,
                    active ? Color.WHITE : 0x55FFFFFF,
                    99));
        }
    }

    private void startCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                cameraProvider = future.get();
                bindCameraUseCases();
            } catch (Exception e) {
                showFeedback("err", "Không mở được camera: " + e.getMessage());
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void bindCameraUseCases() {
        if (cameraProvider == null) return;
        cameraProvider.unbindAll();

        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());

        ResolutionSelector resSelector = new ResolutionSelector.Builder()
                .setResolutionStrategy(new ResolutionStrategy(
                        new Size(1920, 1080),
                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                .build();

        ImageAnalysis analysis = new ImageAnalysis.Builder()
                .setResolutionSelector(resSelector)
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build();

        CameraSelector selector = CameraSelector.DEFAULT_BACK_CAMERA;
        camera = cameraProvider.bindToLifecycle(this, selector, preview, analysis);

        if (camera.getCameraInfo().hasFlashUnit()) {
            btnTorch.setVisibility(View.VISIBLE);
        }

        ZoomState zs = camera.getCameraInfo().getZoomState().getValue();
        if (zs != null) {
            minZoom = zs.getMinZoomRatio();
            maxZoom = Math.min(6.0f, zs.getMaxZoomRatio());
        }
        setupZoomButtons();

        // Khởi đầu nhẹ 1.5x (nếu máy hỗ trợ) giúp đọc QR CCCD rõ hơn ở khoảng cách tối ưu lấy nét
        if (maxZoom >= 1.5f) {
            camera.getCameraControl().setZoomRatio(1.5f);
        }

        // Bật ML Kit Auto-Zoom: tự động phóng to khi phát hiện QR nhỏ/xa trên thẻ CCCD
        ZoomSuggestionOptions zoomOpts = new ZoomSuggestionOptions.Builder(zoomRatio -> {
            if (camera == null || userPinnedZoom) return false;
            float clamped = Math.max(minZoom, Math.min(Math.min(maxZoom, 4.5f), zoomRatio));
            camera.getCameraControl().setZoomRatio(clamped);
            return true;
        }).setMaxSupportedZoomRatio(Math.min(maxZoom, 4.5f)).build();

        BarcodeScannerOptions opts = new BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .setZoomSuggestionOptions(zoomOpts)
                .build();

        barcodeScanner = BarcodeScanning.getClient(opts);
        analysis.setAnalyzer(analysisExecutor, this::analyzeImage);
    }

    @OptIn(markerClass = ExperimentalGetImage.class)
    private void analyzeImage(@NonNull ImageProxy imageProxy) {
        Image mediaImage = imageProxy.getImage();
        if (mediaImage == null || barcodeScanner == null || finishedSingle) {
            imageProxy.close();
            return;
        }
        InputImage input = InputImage.fromMediaImage(
                mediaImage, imageProxy.getImageInfo().getRotationDegrees());

        barcodeScanner.process(input)
                .addOnSuccessListener(barcodes -> {
                    if (barcodes == null || barcodes.isEmpty()) return;
                    for (Barcode bc : barcodes) {
                        String raw = bc.getRawValue();
                        if (raw != null && !raw.trim().isEmpty()) {
                            handleDecodedQr(raw.trim());
                            break;
                        }
                    }
                })
                .addOnCompleteListener(task -> imageProxy.close());
    }

    private void handleDecodedQr(String raw) {
        long now = System.currentTimeMillis();
        if (raw.equals(lastText) && (now - lastTime) < 2500L) {
            return;
        }
        lastText = raw;
        lastTime = now;

        if (!continuousMode) {
            finishedSingle = true;
            mainHandler.post(() -> {
                Intent res = new Intent();
                res.putExtra(EXTRA_RESULT_TEXT, raw);
                setResult(RESULT_OK, res);
                finish();
            });
            return;
        }

        // Chế độ quét liên tục: gửi ngay sang JS để lưu & nhận phản hồi hiển thị lên HUD
        CCCDScannerPlugin.emitQrScan(raw);
    }
}
