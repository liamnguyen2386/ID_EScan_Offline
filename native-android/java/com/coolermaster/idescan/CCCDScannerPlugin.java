package com.coolermaster.idescan;

import android.app.Activity;
import android.content.Intent;
import android.nfc.NfcAdapter;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.ref.WeakReference;

/**
 * Capacitor Plugin kết nối giao diện WebView với:
 *   1. Bộ quét QR Native Android (CameraX + Google ML Kit Barcode + Auto-Zoom)
 *   2. Bộ đọc Chip NFC thẻ CCCD Việt Nam (MRZ OCR -> ISO-DEP BAC/PACE -> DG13)
 */
@CapacitorPlugin(name = "CCCDScanner")
public class CCCDScannerPlugin extends Plugin {

    private static WeakReference<CCCDScannerPlugin> activePlugin = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePlugin = new WeakReference<>(this);
    }

    public static void emitQrScan(String rawText) {
        CCCDScannerPlugin plugin = activePlugin.get();
        if (plugin != null && rawText != null) {
            JSObject data = new JSObject();
            data.put("text", rawText);
            plugin.notifyListeners("qrScanned", data);
        }
    }

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        JSObject ret = new JSObject();
        ret.put("nativeQr", true);
        ret.put("nfcSupported", adapter != null);
        ret.put("nfcEnabled", adapter != null && adapter.isEnabled());
        call.resolve(ret);
    }

    @PluginMethod
    public void startNativeQrScan(PluginCall call) {
        activePlugin = new WeakReference<>(this);
        boolean continuous = call.getBoolean("continuous", true);
        Intent intent = new Intent(getContext(), NativeQrScannerActivity.class);
        intent.putExtra(NativeQrScannerActivity.EXTRA_CONTINUOUS, continuous);
        startActivityForResult(call, intent, "onQrResult");
    }

    @ActivityCallback
    private void onQrResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            if (data.getBooleanExtra(NativeQrScannerActivity.EXTRA_SWITCH_TO_NFC, false)) {
                ret.put("switchToNfc", true);
                call.resolve(ret);
                return;
            }
            String text = data.getStringExtra(NativeQrScannerActivity.EXTRA_RESULT_TEXT);
            ret.put("text", text != null ? text : "");
            call.resolve(ret);
            return;
        }
        if (data != null && data.hasExtra("error")) {
            call.reject(data.getStringExtra("error"));
            return;
        }
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void showScanFeedback(PluginCall call) {
        String state = call.getString("state", "ok");
        String message = call.getString("message", "");
        NativeQrScannerActivity.dispatchFeedback(state, message);
        call.resolve();
    }

    @PluginMethod
    public void startNfcChipScan(PluginCall call) {
        activePlugin = new WeakReference<>(this);
        Intent intent = new Intent(getContext(), NfcChipReaderActivity.class);
        startActivityForResult(call, intent, "onNfcResult");
    }

    @ActivityCallback
    private void onNfcResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            String source = data.getStringExtra(NfcChipReaderActivity.EXTRA_SOURCE);
            String[] fields = data.getStringArrayExtra(NfcChipReaderActivity.EXTRA_FIELDS);
            JSArray arr = new JSArray();
            if (fields != null) {
                for (String f : fields) {
                    arr.put(f != null ? f : "");
                }
            }
            ret.put("source", source != null ? source : "nfc");
            ret.put("fields", arr);
            call.resolve(ret);
            return;
        }
        ret.put("cancelled", true);
        call.resolve(ret);
    }
}
