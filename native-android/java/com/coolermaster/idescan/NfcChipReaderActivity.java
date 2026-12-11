package com.coolermaster.idescan;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.Image;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.text.InputType;
import android.util.Size;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import net.sf.scuba.smartcards.CardService;

import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.jmrtd.BACKey;
import org.jmrtd.BACKeySpec;
import org.jmrtd.PassportService;
import org.jmrtd.lds.CardAccessFile;
import org.jmrtd.lds.PACEInfo;
import org.jmrtd.lds.SecurityInfo;
import org.jmrtd.lds.icao.DG1File;
import org.jmrtd.lds.icao.MRZInfo;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.Security;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Luồng 2 bước đọc Chip NFC thẻ Căn cước / CCCD gắn chip Việt Nam (100% ngoại tuyến):
 *   Bước 1: Quét 3 dòng mã MRZ mặt sau bằng CameraX + ML Kit OCR (hoặc nhập tay khóa MRZ)
 *           để lấy khóa xác thực BAC/PACE (9 số cuối CCCD + Ngày sinh + Ngày hết hạn).
 *   Bước 2: Áp sát thẻ vào cảm biến NFC mặt lưng điện thoại -> đọc EF_DG13 + EF_DG1
 *           lấy đầy đủ họ tên có dấu, địa chỉ thường trú, ngày cấp, số CMND cũ.
 */
public class NfcChipReaderActivity extends AppCompatActivity {

    public static final String EXTRA_SOURCE = "source";   // "nfc" | "mrz"
    public static final String EXTRA_FIELDS = "fields";   // String[7]
    private static final int REQ_CAMERA = 1002;

    // Step 1 views (MRZ Camera)
    private FrameLayout stepMrzContainer;
    private PreviewView previewView;
    private Button btnTorch;
    private TextView mrzStatusText;

    // Step 2 views (NFC Tap)
    private LinearLayout stepNfcContainer;
    private TextView nfcKeySummary;
    private TextView nfcStatusBadge;
    private TextView nfcStatusDetail;
    private Button btnOpenNfcSettings;

    private ProcessCameraProvider cameraProvider;
    private Camera camera;
    private TextRecognizer textRecognizer;
    private ExecutorService bgExecutor;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private NfcAdapter nfcAdapter;
    private boolean torchOn = false;
    private boolean inNfcStep = false;
    private final AtomicBoolean mrzLocked = new AtomicBoolean(false);
    private final AtomicBoolean nfcReading = new AtomicBoolean(false);
    private MrzParser.MrzResult currentMrz;

    static {
        try {
            Security.removeProvider("BC");
            Security.insertProviderAt(new BouncyCastleProvider(), 1);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        bgExecutor = Executors.newFixedThreadPool(2);
        nfcAdapter = NfcAdapter.getDefaultAdapter(this);
        textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);

        buildUi();
        enterMrzStep();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (inNfcStep) {
            enableNfcReaderIfAvailable();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        disableNfcReader();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        disableNfcReader();
        mainHandler.removeCallbacksAndMessages(null);
        if (textRecognizer != null) {
            try { textRecognizer.close(); } catch (Exception ignored) {}
        }
        if (cameraProvider != null) {
            try { cameraProvider.unbindAll(); } catch (Exception ignored) {}
        }
        if (bgExecutor != null) {
            bgExecutor.shutdown();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startMrzCamera();
            } else {
                mrzStatusText.setText("Chưa cấp quyền Camera — bạn có thể bấm \"Nhập tay\" ở góc trên.");
            }
        }
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private GradientDrawable roundedBg(int fill, int stroke, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fill);
        gd.setCornerRadius(dp(radiusDp));
        if (stroke != 0) gd.setStroke(dp(1), stroke);
        return gd;
    }

    private Button makeBtn(String text, int bg, int stroke, int fg) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(fg);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        b.setPadding(dp(14), dp(10), dp(14), dp(10));
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setBackground(roundedBg(bg, stroke, 12));
        return b;
    }

    private void vibrate(long ms) {
        try {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(ms);
            }
        } catch (Throwable ignored) {}
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0B1320);

        // ==================== STEP 1: QUÉT MRZ MẶT SAU ====================
        stepMrzContainer = new FrameLayout(this);
        previewView = new PreviewView(this);
        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        stepMrzContainer.addView(previewView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout mrzHud = new LinearLayout(this);
        mrzHud.setOrientation(LinearLayout.VERTICAL);
        mrzHud.setPadding(dp(14), dp(42), dp(14), dp(26));
        stepMrzContainer.addView(mrzHud, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout mrzTop = new LinearLayout(this);
        mrzTop.setOrientation(LinearLayout.HORIZONTAL);
        mrzTop.setGravity(Gravity.CENTER_VERTICAL);

        Button btnClose1 = makeBtn("✕ Đóng", 0xAA0F172A, 0x55FFFFFF, Color.WHITE);
        btnClose1.setOnClickListener(v -> finish());
        mrzTop.addView(btnClose1);

        mrzTop.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));

        btnTorch = makeBtn("Đèn flash", 0xAA0F172A, 0x55FFFFFF, Color.WHITE);
        btnTorch.setVisibility(View.GONE);
        btnTorch.setOnClickListener(v -> toggleTorch());
        LinearLayout.LayoutParams lpT = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpT.rightMargin = dp(8);
        mrzTop.addView(btnTorch, lpT);

        Button btnManual = makeBtn("Nhập tay", 0xDD0065CA, 0x8893C5FD, Color.WHITE);
        btnManual.setOnClickListener(v -> openManualKeyDialog());
        mrzTop.addView(btnManual);
        mrzHud.addView(mrzTop, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout mrzCenter = new LinearLayout(this);
        mrzCenter.setOrientation(LinearLayout.VERTICAL);
        mrzCenter.setGravity(Gravity.CENTER);

        TextView stepLabel1 = new TextView(this);
        stepLabel1.setText("BƯỚC 1/2 · QUÉT MÃ MRZ MẶT SAU THẺ");
        stepLabel1.setTextColor(0xFF93C5FD);
        stepLabel1.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        stepLabel1.setPadding(dp(12), dp(6), dp(12), dp(6));
        stepLabel1.setBackground(roundedBg(0xBB0F172A, 0x5593C5FD, 99));
        LinearLayout.LayoutParams lpS1 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpS1.bottomMargin = dp(14);
        mrzCenter.addView(stepLabel1, lpS1);

        // Khung ngang vừa khít 3 dòng MRZ
        View mrzBox = new View(this);
        GradientDrawable boxBg = new GradientDrawable();
        boxBg.setColor(0x18FFFFFF);
        boxBg.setCornerRadius(dp(14));
        boxBg.setStroke(dp(3), 0xFF38BDF8);
        mrzBox.setBackground(boxBg);
        mrzCenter.addView(mrzBox, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(128)));

        mrzStatusText = new TextView(this);
        mrzStatusText.setText("Căn 3 dòng chữ IDVNM... ở mặt sau thẻ CCCD vào khung xanh");
        mrzStatusText.setTextColor(Color.WHITE);
        mrzStatusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        mrzStatusText.setGravity(Gravity.CENTER);
        mrzStatusText.setPadding(dp(14), dp(9), dp(14), dp(9));
        mrzStatusText.setBackground(roundedBg(0xBB0F172A, 0x33FFFFFF, 12));
        LinearLayout.LayoutParams lpMs = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpMs.topMargin = dp(14);
        mrzCenter.addView(mrzStatusText, lpMs);

        mrzHud.addView(mrzCenter, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        root.addView(stepMrzContainer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // ==================== STEP 2: CHẠM THẺ VÀO NFC ====================
        stepNfcContainer = new LinearLayout(this);
        stepNfcContainer.setOrientation(LinearLayout.VERTICAL);
        stepNfcContainer.setBackgroundColor(0xFF0F172A);
        stepNfcContainer.setPadding(dp(18), dp(44), dp(18), dp(26));
        stepNfcContainer.setVisibility(View.GONE);

        LinearLayout nfcTop = new LinearLayout(this);
        nfcTop.setOrientation(LinearLayout.HORIZONTAL);
        nfcTop.setGravity(Gravity.CENTER_VERTICAL);
        Button btnClose2 = makeBtn("✕ Đóng", 0xFF1E293B, 0x44FFFFFF, Color.WHITE);
        btnClose2.setOnClickListener(v -> finish());
        nfcTop.addView(btnClose2);
        nfcTop.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        Button btnRescan = makeBtn("Quét lại MRZ", 0xFF1E293B, 0x44FFFFFF, Color.WHITE);
        btnRescan.setOnClickListener(v -> enterMrzStep());
        nfcTop.addView(btnRescan);
        stepNfcContainer.addView(nfcTop, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout nfcCard = new LinearLayout(this);
        nfcCard.setOrientation(LinearLayout.VERTICAL);
        nfcCard.setGravity(Gravity.CENTER_HORIZONTAL);
        nfcCard.setPadding(dp(20), dp(24), dp(20), dp(24));
        nfcCard.setBackground(roundedBg(0xFF1E293B, 0x4438BDF8, 18));
        LinearLayout.LayoutParams lpCard = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpCard.topMargin = dp(24);
        stepNfcContainer.addView(nfcCard, lpCard);

        TextView stepLabel2 = new TextView(this);
        stepLabel2.setText("BƯỚC 2/2 · ĐỌC CHIP NFC");
        stepLabel2.setTextColor(0xFF38BDF8);
        stepLabel2.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        nfcCard.addView(stepLabel2);

        TextView nfcIcon = new TextView(this);
        nfcIcon.setText("(( NFC ))");
        nfcIcon.setTextColor(0xFF4ADE80);
        nfcIcon.setTextSize(TypedValue.COMPLEX_UNIT_SP, 32f);
        nfcIcon.setGravity(Gravity.CENTER);
        nfcIcon.setPadding(dp(20), dp(18), dp(20), dp(18));
        nfcIcon.setBackground(roundedBg(0x224ADE80, 0x884ADE80, 99));
        LinearLayout.LayoutParams lpIcon = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpIcon.topMargin = dp(18);
        lpIcon.bottomMargin = dp(18);
        nfcCard.addView(nfcIcon, lpIcon);

        nfcStatusBadge = new TextView(this);
        nfcStatusBadge.setText("Áp sát thẻ CCCD vào mặt lưng điện thoại");
        nfcStatusBadge.setTextColor(Color.WHITE);
        nfcStatusBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f);
        nfcStatusBadge.setGravity(Gravity.CENTER);
        nfcCard.addView(nfcStatusBadge);

        nfcStatusDetail = new TextView(this);
        nfcStatusDetail.setText("Giữ yên thẻ tại vùng cảm biến NFC (phía trên hoặc giữa mặt lưng máy) trong 1–2 giây để đọc đầy đủ thông tin có dấu.");
        nfcStatusDetail.setTextColor(0xFFCBD5E1);
        nfcStatusDetail.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        nfcStatusDetail.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lpDet = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpDet.topMargin = dp(10);
        nfcCard.addView(nfcStatusDetail, lpDet);

        nfcKeySummary = new TextView(this);
        nfcKeySummary.setTextColor(0xFF93C5FD);
        nfcKeySummary.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        nfcKeySummary.setGravity(Gravity.CENTER);
        nfcKeySummary.setPadding(dp(12), dp(10), dp(12), dp(10));
        nfcKeySummary.setBackground(roundedBg(0xFF0F172A, 0x3393C5FD, 10));
        LinearLayout.LayoutParams lpSum = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpSum.topMargin = dp(18);
        nfcCard.addView(nfcKeySummary, lpSum);

        btnOpenNfcSettings = makeBtn("Mở Cài đặt để bật NFC", 0xFFF59E0B, 0, 0xFF111827);
        btnOpenNfcSettings.setVisibility(View.GONE);
        btnOpenNfcSettings.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Settings.ACTION_NFC_SETTINGS));
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_SETTINGS));
            }
        });
        LinearLayout.LayoutParams lpSet = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpSet.topMargin = dp(14);
        nfcCard.addView(btnOpenNfcSettings, lpSet);

        stepNfcContainer.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1f));

        Button btnSaveMrzOnly = makeBtn("Lưu tạm thông tin từ MRZ (không cần NFC)", 0xFF334155, 0x44FFFFFF, Color.WHITE);
        btnSaveMrzOnly.setOnClickListener(v -> returnMrzFallback());
        stepNfcContainer.addView(btnSaveMrzOnly, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(stepNfcContainer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
    }

    private void enterMrzStep() {
        inNfcStep = false;
        disableNfcReader();
        mrzLocked.set(false);
        nfcReading.set(false);
        currentMrz = null;
        stepNfcContainer.setVisibility(View.GONE);
        stepMrzContainer.setVisibility(View.VISIBLE);
        mrzStatusText.setText("Căn 3 dòng chữ IDVNM... ở mặt sau thẻ CCCD vào khung xanh");

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startMrzCamera();
        } else {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
        }
    }

    private void enterNfcStep(MrzParser.MrzResult mrz) {
        currentMrz = mrz;
        inNfcStep = true;
        nfcReading.set(false);
        if (cameraProvider != null) {
            try { cameraProvider.unbindAll(); } catch (Exception ignored) {}
        }
        torchOn = false;

        stepMrzContainer.setVisibility(View.GONE);
        stepNfcContainer.setVisibility(View.VISIBLE);

        String idShown = !mrz.cccd12.isEmpty() ? mrz.cccd12 : mrz.docNumber;
        StringBuilder sb = new StringBuilder();
        sb.append("Đã nhận khóa MRZ: ").append(idShown);
        if (!mrz.dobFormatted.isEmpty()) sb.append(" · NS: ").append(mrz.dobFormatted);
        if (!mrz.fullNameNoAccent.isEmpty()) sb.append("\n").append(mrz.fullNameNoAccent);
        nfcKeySummary.setText(sb.toString());

        enableNfcReaderIfAvailable();
    }

    private void toggleTorch() {
        if (camera == null || !camera.getCameraInfo().hasFlashUnit()) return;
        torchOn = !torchOn;
        camera.getCameraControl().enableTorch(torchOn);
        btnTorch.setText(torchOn ? "Đèn: Bật" : "Đèn flash");
        btnTorch.setTextColor(torchOn ? 0xFF111827 : Color.WHITE);
        btnTorch.setBackground(roundedBg(torchOn ? 0xFFF59E0B : 0xAA0F172A, 0x55FFFFFF, 12));
    }

    private void startMrzCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                cameraProvider = future.get();
                cameraProvider.unbindAll();

                Preview preview = new Preview.Builder().build();
                preview.setSurfaceProvider(previewView.getSurfaceProvider());

                ResolutionSelector resSelector = new ResolutionSelector.Builder()
                        .setResolutionStrategy(new ResolutionStrategy(
                                new Size(1280, 720),
                                ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                        .build();

                ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setResolutionSelector(resSelector)
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();

                camera = cameraProvider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
                if (camera.getCameraInfo().hasFlashUnit()) {
                    btnTorch.setVisibility(View.VISIBLE);
                }
                analysis.setAnalyzer(bgExecutor, this::analyzeMrzFrame);
            } catch (Exception e) {
                mrzStatusText.setText("Không mở được camera: " + e.getMessage());
            }
        }, ContextCompat.getMainExecutor(this));
    }

    @OptIn(markerClass = ExperimentalGetImage.class)
    private void analyzeMrzFrame(@NonNull ImageProxy imageProxy) {
        Image mediaImage = imageProxy.getImage();
        if (mediaImage == null || mrzLocked.get() || inNfcStep) {
            imageProxy.close();
            return;
        }
        InputImage input = InputImage.fromMediaImage(
                mediaImage, imageProxy.getImageInfo().getRotationDegrees());
        textRecognizer.process(input)
                .addOnSuccessListener(visionText -> {
                    if (mrzLocked.get() || visionText == null) return;
                    MrzParser.MrzResult parsed = MrzParser.parse(visionText.getText());
                    if (parsed != null && mrzLocked.compareAndSet(false, true)) {
                        vibrate(80);
                        mainHandler.post(() -> enterNfcStep(parsed));
                    }
                })
                .addOnCompleteListener(task -> imageProxy.close());
    }

    private void openManualKeyDialog() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(20), dp(14), dp(20), dp(6));

        EditText etDoc = new EditText(this);
        etDoc.setHint("Số CCCD 12 số (hoặc 9 số cuối)");
        etDoc.setInputType(InputType.TYPE_CLASS_NUMBER);
        form.addView(etDoc);

        EditText etDob = new EditText(this);
        etDob.setHint("Ngày sinh (dd/MM/yyyy, VD: 15/08/2002)");
        etDob.setInputType(InputType.TYPE_CLASS_DATETIME);
        form.addView(etDob);

        EditText etDoe = new EditText(this);
        etDoe.setHint("Ngày hết hạn trên thẻ (dd/MM/yyyy)");
        etDoe.setInputType(InputType.TYPE_CLASS_DATETIME);
        form.addView(etDoe);

        new AlertDialog.Builder(this)
                .setTitle("Nhập khóa mở chip NFC")
                .setMessage("Nhập thông tin in trên thẻ CCCD để kết nối chip NFC:")
                .setView(form)
                .setPositiveButton("Tiếp tục", (d, w) -> {
                    String digits = etDoc.getText().toString().replaceAll("[^0-9]", "");
                    String dobYy = MrzParser.dateToYymmdd(etDob.getText().toString());
                    String doeYy = MrzParser.dateToYymmdd(etDoe.getText().toString());
                    if (digits.length() < 9 || dobYy == null || doeYy == null) {
                        mrzStatusText.setText("Thông tin chưa hợp lệ (cần ít nhất 9 số CCCD và ngày dd/MM/yyyy).");
                        return;
                    }
                    String cccd12 = digits.length() >= 12 ? digits.substring(0, 12) : "";
                    String doc9 = digits.length() >= 12 ? cccd12.substring(3, 12) : digits.substring(0, 9);
                    String dobFmt = MrzParser.formatDobFromMrz(dobYy, cccd12);
                    MrzParser.MrzResult manual = new MrzParser.MrzResult(
                            doc9, cccd12, dobYy, doeYy, dobFmt, "", "");
                    mrzLocked.set(true);
                    enterNfcStep(manual);
                })
                .setNegativeButton("Hủy", null)
                .show();
    }

    private void enableNfcReaderIfAvailable() {
        if (nfcAdapter == null) {
            nfcStatusBadge.setText("Thiết bị không hỗ trợ NFC");
            nfcStatusBadge.setTextColor(0xFFFBBF24);
            nfcStatusDetail.setText("Điện thoại này không có cảm biến NFC. Bạn có thể bấm nút bên dưới để lưu tạm dữ liệu từ mã MRZ.");
            btnOpenNfcSettings.setVisibility(View.GONE);
            return;
        }
        if (!nfcAdapter.isEnabled()) {
            nfcStatusBadge.setText("NFC đang tắt");
            nfcStatusBadge.setTextColor(0xFFFBBF24);
            nfcStatusDetail.setText("Hãy bật NFC trong Cài đặt rồi quay lại màn hình này để chạm thẻ CCCD.");
            btnOpenNfcSettings.setVisibility(View.VISIBLE);
            return;
        }
        btnOpenNfcSettings.setVisibility(View.GONE);
        nfcStatusBadge.setText("Áp sát thẻ CCCD vào mặt lưng điện thoại");
        nfcStatusBadge.setTextColor(Color.WHITE);
        nfcStatusDetail.setText("Giữ yên thẻ tại vùng cảm biến NFC trong 1–2 giây để đọc đầy đủ thông tin có dấu.");

        Bundle opts = new Bundle();
        opts.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250);
        int flags = NfcAdapter.FLAG_READER_NFC_A
                | NfcAdapter.FLAG_READER_NFC_B
                | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
        nfcAdapter.enableReaderMode(this, this::onTagDiscovered, flags, opts);
    }

    private void disableNfcReader() {
        if (nfcAdapter != null) {
            try { nfcAdapter.disableReaderMode(this); } catch (Exception ignored) {}
        }
    }

    private void updateNfcUi(String title, int color, String detail) {
        mainHandler.post(() -> {
            nfcStatusBadge.setText(title);
            nfcStatusBadge.setTextColor(color);
            nfcStatusDetail.setText(detail);
        });
    }

    private void onTagDiscovered(Tag tag) {
        if (!inNfcStep || currentMrz == null) return;
        IsoDep isoDep = IsoDep.get(tag);
        if (isoDep == null) {
            updateNfcUi("Không phải thẻ CCCD gắn chip", 0xFFF87171, "Hãy dùng thẻ Căn cước / CCCD gắn chip Việt Nam.");
            return;
        }
        if (!nfcReading.compareAndSet(false, true)) return;

        vibrate(50);
        updateNfcUi("Đang đọc chip CCCD...", 0xFF38BDF8, "Giữ yên thẻ sát mặt lưng điện thoại, không nhấc ra!");

        bgExecutor.execute(() -> readChipTask(isoDep, currentMrz));
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[1024];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private boolean authenticateChip(PassportService ps, MrzParser.MrzResult mrz) throws Exception {
        Set<String> candidates = new LinkedHashSet<>();
        if (mrz.docNumber != null && !mrz.docNumber.isEmpty()) candidates.add(mrz.docNumber);
        if (mrz.cccd12 != null && !mrz.cccd12.isEmpty()) candidates.add(mrz.cccd12);

        Exception lastErr = null;
        for (String doc : candidates) {
            BACKeySpec bacKey = new BACKey(doc, mrz.dobYymmdd, mrz.doeYymmdd);

            // 1. Thử BAC trước (nhanh ~80ms, ổn định trên toàn bộ thẻ CCCD gắn chip VN)
            try {
                ps.sendSelectApplet(false);
                ps.doBAC(bacKey);
                return true;
            } catch (Exception e) {
                lastErr = e;
            }

            // 2. Dự phòng PACE qua EF_CARD_ACCESS nếu thẻ yêu cầu PACE
            try {
                CardAccessFile cardAccess = new CardAccessFile(
                        ps.getInputStream(PassportService.EF_CARD_ACCESS));
                Collection<SecurityInfo> infos = cardAccess.getSecurityInfos();
                for (SecurityInfo si : infos) {
                    if (si instanceof PACEInfo) {
                        PACEInfo pi = (PACEInfo) si;
                        ps.doPACE(bacKey, pi.getObjectIdentifier(),
                                PACEInfo.toParameterSpec(pi.getParameterId()), pi.getParameterId());
                        ps.sendSelectApplet(true);
                        return true;
                    }
                }
            } catch (Exception e) {
                lastErr = e;
            }
        }
        if (lastErr != null) throw lastErr;
        return false;
    }

    private void readChipTask(IsoDep isoDep, MrzParser.MrzResult mrz) {
        PassportService ps = null;
        try {
            isoDep.setTimeout(10000);
            CardService cardService = CardService.getInstance(isoDep);
            cardService.open();
            ps = new PassportService(
                    cardService,
                    PassportService.NORMAL_MAX_TRANCEIVE_LENGTH,
                    PassportService.DEFAULT_MAX_BLOCKSIZE,
                    false,
                    false
            );
            ps.open();

            updateNfcUi("Đang xác thực chip...", 0xFF38BDF8, "Giữ yên thẻ thêm 1 giây...");
            authenticateChip(ps, mrz);

            updateNfcUi("Đang trích xuất thông tin...", 0xFF4ADE80, "Đang đọc họ tên có dấu, thường trú, ngày cấp...");

            // Đọc EF_DG13 (thông tin công dân Việt Nam đầy đủ tiếng Việt có dấu)
            Dg13Parser.Dg13Info dg13 = new Dg13Parser.Dg13Info();
            try (InputStream dg13In = ps.getInputStream(PassportService.EF_DG13)) {
                byte[] dg13Bytes = readAllBytes(dg13In);
                dg13 = Dg13Parser.parse(dg13Bytes);
            } catch (Exception ignored) {}

            // Đọc EF_DG1 (nhỏ ~95 byte) làm nguồn bổ sung nếu trường nào trong DG13 trống
            MRZInfo dg1Mrz = null;
            try (InputStream dg1In = ps.getInputStream(PassportService.EF_DG1)) {
                DG1File dg1File = new DG1File(dg1In);
                dg1Mrz = dg1File.getMRZInfo();
            } catch (Exception ignored) {}

            String[] f = dg13.toSevenFields();

            // Hợp nhất dự phòng từ DG1 và MRZ nếu có trường trống
            if (f[0].isEmpty()) {
                if (dg1Mrz != null && dg1Mrz.getOptionalData1() != null) {
                    String opt1 = dg1Mrz.getOptionalData1().replaceAll("[^0-9]", "");
                    if (opt1.length() >= 12) f[0] = opt1.substring(0, 12);
                }
                if (f[0].isEmpty()) f[0] = !mrz.cccd12.isEmpty() ? mrz.cccd12 : mrz.docNumber;
            }
            if (f[2].isEmpty()) {
                if (dg1Mrz != null) {
                    String p = (dg1Mrz.getPrimaryIdentifier() + " " + dg1Mrz.getSecondaryIdentifier())
                            .replace('<', ' ').replaceAll("\\s+", " ").trim();
                    f[2] = p;
                }
                if (f[2].isEmpty()) f[2] = mrz.fullNameNoAccent;
            }
            if (f[3].isEmpty()) {
                f[3] = mrz.dobFormatted;
            }
            if (f[4].isEmpty()) {
                f[4] = mrz.genderVN;
            }

            if (f[0].isEmpty() || f[2].isEmpty()) {
                throw new IOException("Không đọc được dữ liệu công dân từ chip.");
            }

            vibrate(140);
            mainHandler.post(() -> {
                Intent res = new Intent();
                res.putExtra(EXTRA_SOURCE, "nfc");
                res.putExtra(EXTRA_FIELDS, f);
                setResult(RESULT_OK, res);
                finish();
            });
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            String friendly;
            if (e instanceof IOException || msg.toLowerCase().contains("tag") || msg.toLowerCase().contains("lost")) {
                friendly = "Mất kết nối — hãy áp sát thẻ vào đúng vùng NFC và giữ yên lâu hơn 1 chút.";
            } else if (msg.toLowerCase().contains("6300") || msg.toLowerCase().contains("mutual") || msg.toLowerCase().contains("bac")) {
                friendly = "Sai khóa xác thực MRZ — hãy bấm \"Quét lại MRZ\" cho đúng thẻ này.";
            } else {
                friendly = "Đọc chip chưa thành công (" + msg + "). Áp lại thẻ để thử lần nữa.";
            }
            updateNfcUi("Thử chạm lại thẻ CCCD", 0xFFFBBF24, friendly);
            nfcReading.set(false);
        } finally {
            if (ps != null) {
                try { ps.close(); } catch (Exception ignored) {}
            }
            try { isoDep.close(); } catch (Exception ignored) {}
        }
    }

    private void returnMrzFallback() {
        if (currentMrz == null) {
            finish();
            return;
        }
        String cccd = !currentMrz.cccd12.isEmpty() ? currentMrz.cccd12 : currentMrz.docNumber;
        String[] f = new String[] {
                cccd,
                "",
                currentMrz.fullNameNoAccent,
                currentMrz.dobFormatted,
                currentMrz.genderVN,
                "",
                ""
        };
        Intent res = new Intent();
        res.putExtra(EXTRA_SOURCE, "mrz");
        res.putExtra(EXTRA_FIELDS, f);
        setResult(RESULT_OK, res);
        finish();
    }
}
