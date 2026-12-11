package com.coolermaster.idescan;

import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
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
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

import net.sf.scuba.smartcards.CardService;

import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.jmrtd.BACKey;
import org.jmrtd.BACKeySpec;
import org.jmrtd.PACEKeySpec;
import org.jmrtd.PassportService;
import org.jmrtd.lds.CardAccessFile;
import org.jmrtd.lds.PACEInfo;
import org.jmrtd.lds.SecurityInfo;
import org.jmrtd.lds.icao.DG1File;
import org.jmrtd.lds.icao.MRZInfo;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.Security;
import java.util.Collection;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.Cipher;

/**
 * Màn hình Scan NFC đọc trực tiếp chip thẻ Căn cước / CCCD gắn chip Việt Nam (100% ngoại tuyến).
 *
 * Dùng mã CAN (6 chữ số cuối của Số Căn cước in trên mặt trước thẻ) qua giao thức PACE
 * chuẩn ICAO 9303 — không cần quét MRZ mặt sau — kèm tùy chọn nhập khóa BAC dự phòng.
 * Đọc tệp EF_DG13 + EF_DG1 để trích xuất đầy đủ 7 trường tiếng Việt có dấu.
 */
public class NfcChipReaderActivity extends AppCompatActivity {

    public static final String EXTRA_SOURCE = "source";   // "nfc"
    public static final String EXTRA_FIELDS = "fields";   // String[7]

    private EditText etCan;
    private TextView nfcStatusBadge;
    private TextView nfcStatusDetail;
    private TextView bacSummaryText;
    private Button btnOpenNfcSettings;

    private NfcAdapter nfcAdapter;
    private ExecutorService bgExecutor;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean nfcReading = new AtomicBoolean(false);

    // Khóa mở chip hiện tại
    private volatile String activeCan = "";
    private volatile String bacDoc9 = "";
    private volatile String bacDobYy = "";
    private volatile String bacDoeYy = "";

    static {
        ensureBouncyCastle();
    }

    private static void ensureBouncyCastle() {
        try {
            Security.removeProvider(BouncyCastleProvider.PROVIDER_NAME);
            Security.insertProviderAt(new BouncyCastleProvider(), 1);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        bgExecutor = Executors.newSingleThreadExecutor();
        nfcAdapter = NfcAdapter.getDefaultAdapter(this);

        // Khởi động trước thuật toán mật mã BouncyCastle để lúc áp thẻ kết nối nhanh (<1 giây)
        bgExecutor.execute(() -> {
            ensureBouncyCastle();
            try {
                MessageDigest.getInstance("SHA-1");
                MessageDigest.getInstance("SHA-256");
                Cipher.getInstance("DESede/CBC/NoPadding");
                KeyFactory.getInstance("ECDH", BouncyCastleProvider.PROVIDER_NAME);
            } catch (Throwable ignored) {}
        });

        buildUi();
        refreshNfcState();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshNfcState();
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
        if (bgExecutor != null) bgExecutor.shutdown();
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
        b.setPadding(dp(14), dp(11), dp(14), dp(11));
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

    private boolean hasValidCredentials() {
        boolean hasCan = activeCan != null && activeCan.length() == 6;
        boolean hasBac = bacDoc9 != null && bacDoc9.length() == 9
                && bacDobYy != null && bacDobYy.length() == 6
                && bacDoeYy != null && bacDoeYy.length() == 6;
        return hasCan || hasBac;
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(0xFF0F172A);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(18), dp(44), dp(18), dp(26));
        scroll.addView(root, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Thanh trên
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);

        Button btnClose = makeBtn("✕ Đóng", 0xFF1E293B, 0x44FFFFFF, Color.WHITE);
        btnClose.setOnClickListener(v -> finish());
        topBar.addView(btnClose);

        TextView title = new TextView(this);
        title.setText("Scan NFC");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f);
        title.setGravity(Gravity.CENTER);
        topBar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button btnBac = makeBtn("Khóa BAC", 0xFF1E293B, 0x4493C5FD, 0xFF93C5FD);
        btnBac.setOnClickListener(v -> openBacDialog());
        topBar.addView(btnBac);

        root.addView(topBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Thẻ nhập mã CAN (6 số cuối CCCD)
        LinearLayout keyCard = new LinearLayout(this);
        keyCard.setOrientation(LinearLayout.VERTICAL);
        keyCard.setPadding(dp(18), dp(18), dp(18), dp(18));
        keyCard.setBackground(roundedBg(0xFF1E293B, 0x4493C5FD, 16));
        LinearLayout.LayoutParams lpKey = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpKey.topMargin = dp(20);
        root.addView(keyCard, lpKey);

        TextView lblCan = new TextView(this);
        lblCan.setText("Nhập 6 số cuối Số Căn cước (mã CAN)");
        lblCan.setTextColor(0xFF93C5FD);
        lblCan.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        keyCard.addView(lblCan);

        TextView subCan = new TextView(this);
        subCan.setText("Hoặc nhập đủ 12 số CCCD (app tự lấy 6 số cuối để mở khóa chip NFC).");
        subCan.setTextColor(0xFF94A3B8);
        subCan.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        LinearLayout.LayoutParams lpSub = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpSub.topMargin = dp(4);
        lpSub.bottomMargin = dp(12);
        keyCard.addView(subCan, lpSub);

        etCan = new EditText(this);
        etCan.setHint("VD: 008429");
        etCan.setHintTextColor(0xFF64748B);
        etCan.setTextColor(Color.WHITE);
        etCan.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f);
        etCan.setGravity(Gravity.CENTER);
        etCan.setInputType(InputType.TYPE_CLASS_NUMBER);
        etCan.setFilters(new InputFilter[] { new InputFilter.LengthFilter(12) });
        etCan.setPadding(dp(14), dp(12), dp(14), dp(12));
        etCan.setBackground(roundedBg(0xFF0F172A, 0x8838BDF8, 12));
        etCan.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override
            public void afterTextChanged(Editable s) {
                String digits = s.toString().replaceAll("[^0-9]", "");
                if (digits.length() >= 6) {
                    activeCan = digits.substring(digits.length() - 6);
                } else {
                    activeCan = "";
                }
                refreshNfcState();
            }
        });
        keyCard.addView(etCan, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        bacSummaryText = new TextView(this);
        bacSummaryText.setTextColor(0xFF4ADE80);
        bacSummaryText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        bacSummaryText.setVisibility(View.GONE);
        LinearLayout.LayoutParams lpBacSum = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpBacSum.topMargin = dp(10);
        keyCard.addView(bacSummaryText, lpBacSum);

        // Thẻ trạng thái chạm NFC
        LinearLayout nfcCard = new LinearLayout(this);
        nfcCard.setOrientation(LinearLayout.VERTICAL);
        nfcCard.setGravity(Gravity.CENTER_HORIZONTAL);
        nfcCard.setPadding(dp(20), dp(24), dp(20), dp(24));
        nfcCard.setBackground(roundedBg(0xFF1E293B, 0x4438BDF8, 18));
        LinearLayout.LayoutParams lpCard = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpCard.topMargin = dp(18);
        root.addView(nfcCard, lpCard);

        TextView nfcIcon = new TextView(this);
        nfcIcon.setText("(( NFC ))");
        nfcIcon.setTextColor(0xFF4ADE80);
        nfcIcon.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f);
        nfcIcon.setGravity(Gravity.CENTER);
        nfcIcon.setPadding(dp(20), dp(14), dp(20), dp(14));
        nfcIcon.setBackground(roundedBg(0x224ADE80, 0x884ADE80, 99));
        LinearLayout.LayoutParams lpIcon = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpIcon.bottomMargin = dp(16);
        nfcCard.addView(nfcIcon, lpIcon);

        nfcStatusBadge = new TextView(this);
        nfcStatusBadge.setTextColor(Color.WHITE);
        nfcStatusBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17.5f);
        nfcStatusBadge.setGravity(Gravity.CENTER);
        nfcCard.addView(nfcStatusBadge);

        nfcStatusDetail = new TextView(this);
        nfcStatusDetail.setTextColor(0xFFCBD5E1);
        nfcStatusDetail.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        nfcStatusDetail.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lpDet = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpDet.topMargin = dp(10);
        nfcCard.addView(nfcStatusDetail, lpDet);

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

        setContentView(scroll);
    }

    private static String dateToYymmdd(String input) {
        if (input == null) return null;
        String d = input.replaceAll("[^0-9]", "");
        if (d.length() == 8) {
            int dd = Integer.parseInt(d.substring(0, 2));
            int mm = Integer.parseInt(d.substring(2, 4));
            if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
            return d.substring(6, 8) + d.substring(2, 4) + d.substring(0, 2);
        }
        if (d.length() == 6) {
            int mm = Integer.parseInt(d.substring(2, 4));
            int dd = Integer.parseInt(d.substring(4, 6));
            if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
            return d;
        }
        return null;
    }

    private void openBacDialog() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(20), dp(14), dp(20), dp(6));

        EditText etDoc = new EditText(this);
        etDoc.setHint("Số CCCD 12 số (hoặc 9 số cuối)");
        etDoc.setInputType(InputType.TYPE_CLASS_NUMBER);
        form.addView(etDoc);

        EditText etDob = new EditText(this);
        etDob.setHint("Ngày sinh (dd/MM/yyyy)");
        etDob.setInputType(InputType.TYPE_CLASS_DATETIME);
        form.addView(etDob);

        EditText etDoe = new EditText(this);
        etDoe.setHint("Ngày hết hạn thẻ (dd/MM/yyyy)");
        etDoe.setInputType(InputType.TYPE_CLASS_DATETIME);
        form.addView(etDoe);

        new AlertDialog.Builder(this)
                .setTitle("Nhập khóa BAC dự phòng")
                .setMessage("Dùng nếu thẻ không hỗ trợ mở khóa bằng 6 số CAN:")
                .setView(form)
                .setPositiveButton("Áp dụng", (d, w) -> {
                    String digits = etDoc.getText().toString().replaceAll("[^0-9]", "");
                    String dobYy = dateToYymmdd(etDob.getText().toString());
                    String doeYy = dateToYymmdd(etDoe.getText().toString());
                    if (digits.length() < 9 || dobYy == null || doeYy == null) {
                        updateNfcUi("Thông tin BAC chưa hợp lệ", 0xFFF87171,
                                "Cần ít nhất 9 chữ số cuối CCCD cùng Ngày sinh và Ngày hết hạn (dd/MM/yyyy).");
                        return;
                    }
                    bacDoc9 = digits.substring(digits.length() - 9);
                    bacDobYy = dobYy;
                    bacDoeYy = doeYy;
                    if (activeCan.isEmpty() && digits.length() >= 6) {
                        activeCan = digits.substring(digits.length() - 6);
                        etCan.setText(activeCan);
                    }
                    bacSummaryText.setText("✔ Đã nạp khóa BAC dự phòng (9 số cuối: " + bacDoc9 + ")");
                    bacSummaryText.setVisibility(View.VISIBLE);
                    refreshNfcState();
                })
                .setNegativeButton("Hủy", null)
                .show();
    }

    private void refreshNfcState() {
        if (nfcAdapter == null) {
            disableNfcReader();
            nfcStatusBadge.setText("Thiết bị không hỗ trợ NFC");
            nfcStatusBadge.setTextColor(0xFFF87171);
            nfcStatusDetail.setText("Điện thoại này không có cảm biến NFC để đọc chip thẻ CCCD.");
            btnOpenNfcSettings.setVisibility(View.GONE);
            return;
        }
        if (!nfcAdapter.isEnabled()) {
            disableNfcReader();
            nfcStatusBadge.setText("NFC đang tắt");
            nfcStatusBadge.setTextColor(0xFFFBBF24);
            nfcStatusDetail.setText("Hãy bật NFC trong Cài đặt rồi quay lại màn hình này.");
            btnOpenNfcSettings.setVisibility(View.VISIBLE);
            return;
        }

        btnOpenNfcSettings.setVisibility(View.GONE);
        if (!hasValidCredentials()) {
            disableNfcReader();
            nfcStatusBadge.setText("Nhập 6 số cuối CCCD ở trên");
            nfcStatusBadge.setTextColor(0xFFE2E8F0);
            nfcStatusDetail.setText("Sau khi nhập đủ 6 chữ số cuối của số CCCD, áp sát thẻ vào mặt lưng điện thoại để đọc chip.");
            return;
        }

        nfcStatusBadge.setText("Sẵn sàng! Áp sát thẻ CCCD vào mặt lưng máy");
        nfcStatusBadge.setTextColor(0xFF4ADE80);
        nfcStatusDetail.setText("Giữ yên thẻ tại vùng cảm biến NFC khoảng 1–2 giây để đọc đầy đủ thông tin có dấu.");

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
        if (!hasValidCredentials()) return;
        IsoDep isoDep = IsoDep.get(tag);
        if (isoDep == null) {
            updateNfcUi("Không phải thẻ CCCD gắn chip", 0xFFF87171, "Hãy dùng thẻ Căn cước / CCCD gắn chip Việt Nam.");
            return;
        }
        if (!nfcReading.compareAndSet(false, true)) return;

        vibrate(50);
        updateNfcUi("Đang đọc chip CCCD...", 0xFF38BDF8, "Giữ yên thẻ sát mặt lưng điện thoại, không nhấc ra!");

        final String canSnap = activeCan;
        final String docSnap = bacDoc9;
        final String dobSnap = bacDobYy;
        final String doeSnap = bacDoeYy;
        bgExecutor.execute(() -> readChipTask(isoDep, canSnap, docSnap, dobSnap, doeSnap));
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

    private boolean authenticateChip(PassportService ps, String can6, String doc9, String dobYy, String doeYy) throws Exception {
        Exception lastErr = null;

        // 1. Ưu tiên PACE bằng mã CAN (6 số cuối CCCD) — chuẩn trên thẻ CCCD gắn chip VN
        if (can6 != null && can6.length() == 6) {
            try {
                CardAccessFile cardAccess = new CardAccessFile(
                        ps.getInputStream(PassportService.EF_CARD_ACCESS));
                Collection<SecurityInfo> infos = cardAccess.getSecurityInfos();
                for (SecurityInfo si : infos) {
                    if (si instanceof PACEInfo) {
                        PACEInfo pi = (PACEInfo) si;
                        ps.doPACE(
                                PACEKeySpec.createCANKey(can6),
                                pi.getObjectIdentifier(),
                                PACEInfo.toParameterSpec(pi.getParameterId()),
                                null
                        );
                        ps.sendSelectApplet(true);
                        return true;
                    }
                }
            } catch (Exception e) {
                lastErr = e;
            }
        }

        // 2. Dự phòng BAC nếu người dùng đã nhập khóa BAC (9 số cuối + NS + Hết hạn)
        if (doc9 != null && doc9.length() == 9 && dobYy != null && dobYy.length() == 6 && doeYy != null && doeYy.length() == 6) {
            try {
                BACKeySpec bacKey = new BACKey(doc9, dobYy, doeYy);
                ps.sendSelectApplet(false);
                ps.doBAC(bacKey);
                return true;
            } catch (Exception e) {
                lastErr = e;
            }
        }

        if (lastErr != null) throw lastErr;
        throw new IOException("Không xác thực được chip CCCD. Hãy kiểm tra lại 6 số cuối CCCD.");
    }

    private void readChipTask(IsoDep isoDep, String can6, String doc9, String dobYy, String doeYy) {
        PassportService ps = null;
        try {
            ensureBouncyCastle();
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
            authenticateChip(ps, can6, doc9, dobYy, doeYy);

            updateNfcUi("Đang trích xuất thông tin...", 0xFF4ADE80, "Đang đọc họ tên có dấu, thường trú, ngày cấp...");

            // Đọc EF_DG13 (thông tin công dân Việt Nam đầy đủ tiếng Việt có dấu)
            Dg13Parser.Dg13Info dg13 = new Dg13Parser.Dg13Info();
            try (InputStream dg13In = ps.getInputStream(PassportService.EF_DG13)) {
                byte[] dg13Bytes = readAllBytes(dg13In);
                dg13 = Dg13Parser.parse(dg13Bytes);
            } catch (Exception ignored) {}

            // Đọc thêm EF_DG1 (nhỏ ~95 byte) làm dự phòng nếu có trường trống trong DG13
            MRZInfo dg1Mrz = null;
            try (InputStream dg1In = ps.getInputStream(PassportService.EF_DG1)) {
                DG1File dg1File = new DG1File(dg1In);
                dg1Mrz = dg1File.getMRZInfo();
            } catch (Exception ignored) {}

            String[] f = dg13.toSevenFields();

            if (f[0].isEmpty() && dg1Mrz != null && dg1Mrz.getOptionalData1() != null) {
                String opt1 = dg1Mrz.getOptionalData1().replaceAll("[^0-9]", "");
                if (opt1.length() >= 12) f[0] = opt1.substring(0, 12);
            }
            if (f[2].isEmpty() && dg1Mrz != null) {
                f[2] = (dg1Mrz.getPrimaryIdentifier() + " " + dg1Mrz.getSecondaryIdentifier())
                        .replace('<', ' ').replaceAll("\\s+", " ").trim();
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
            String lower = msg.toLowerCase();
            String friendly;
            if (e instanceof IOException || lower.contains("tag") || lower.contains("lost") || lower.contains("timeout")) {
                friendly = "Mất kết nối — hãy áp sát thẻ vào đúng vùng NFC mặt lưng và giữ yên lâu hơn 1 chút.";
            } else if (lower.contains("6300") || lower.contains("pace") || lower.contains("mutual") || lower.contains("6982")) {
                friendly = "Sai 6 số cuối CCCD (mã CAN) hoặc thẻ cần khóa BAC — hãy kiểm tra lại 6 số vừa nhập.";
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
}
