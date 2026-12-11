package com.coolermaster.idescan;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Bộ phân tích tệp EF_DG13 (ASN.1 DER / BER-TLV) trong chip NFC
 * của thẻ Căn cước / CCCD gắn chip Việt Nam.
 *
 * Chỉ số trường chuẩn trong DG13 Việt Nam:
 *   1: Số Căn cước (12 chữ số)
 *   2: Họ và tên (UTF-8 tiếng Việt có dấu)
 *   3: Ngày sinh (dd/MM/yyyy)
 *   4: Giới tính (Nam / Nữ)
 *   8: Quê quán
 *   9: Nơi thường trú (UTF-8 tiếng Việt có dấu)
 *  11: Ngày cấp (dd/MM/yyyy)
 *  12: Ngày hết hạn
 *  15: Số CMND cũ (9 chữ số)
 */
public final class Dg13Parser {

    public static final class Dg13Info {
        public String cccd = "";
        public String oldCmnd = "";
        public String fullName = "";
        public String dateOfBirth = "";
        public String gender = "";
        public String residenceAddress = "";
        public String issueDate = "";
        public String expiryDate = "";
        public String placeOfOrigin = "";

        /** Trả về đúng 7 trường theo chuẩn QR CCCD Việt Nam. */
        public String[] toSevenFields() {
            return new String[] {
                cccd,
                oldCmnd,
                fullName,
                normalizeDate(dateOfBirth),
                gender,
                residenceAddress,
                normalizeDate(issueDate)
            };
        }
    }

    private Dg13Parser() {}

    private static final class TlvNode {
        final int tag;
        final boolean constructed;
        final int valueStart;
        final int valueLen;
        final int nextOffset;

        TlvNode(int tag, boolean constructed, int valueStart, int valueLen, int nextOffset) {
            this.tag = tag;
            this.constructed = constructed;
            this.valueStart = valueStart;
            this.valueLen = valueLen;
            this.nextOffset = nextOffset;
        }
    }

    private static TlvNode readTlv(byte[] data, int offset, int limit) {
        if (offset >= limit) return null;
        int pos = offset;
        int first = data[pos++] & 0xFF;
        boolean constructed = (first & 0x20) != 0;
        int tag = first;
        if ((first & 0x1F) == 0x1F) {
            // Multi-byte tag
            tag = first;
            while (pos < limit) {
                int b = data[pos++] & 0xFF;
                tag = (tag << 8) | b;
                if ((b & 0x80) == 0) break;
            }
        }
        if (pos >= limit) return null;

        int lenByte = data[pos++] & 0xFF;
        int len;
        if ((lenByte & 0x80) == 0) {
            len = lenByte;
        } else {
            int numBytes = lenByte & 0x7F;
            if (numBytes == 0 || numBytes > 4 || pos + numBytes > limit) return null;
            len = 0;
            for (int i = 0; i < numBytes; i++) {
                len = (len << 8) | (data[pos++] & 0xFF);
            }
        }
        if (len < 0 || pos + len > limit) return null;
        return new TlvNode(tag, constructed, pos, len, pos + len);
    }

    private static boolean isStringTag(int tag) {
        return tag == 0x0C   // UTF8String
            || tag == 0x13   // PrintableString
            || tag == 0x16   // IA5String
            || tag == 0x12   // NumericString
            || tag == 0x04;  // OCTET STRING
    }

    private static void walk(byte[] data, int start, int end, Map<Integer, String> fields) {
        int pos = start;
        while (pos < end) {
            TlvNode node = readTlv(data, pos, end);
            if (node == null) break;
            pos = node.nextOffset;

            if (node.tag == 0x30 && node.constructed) {
                // Kiểm tra mẫu SEQUENCE { INTEGER(fieldId), STRING(value) }
                TlvNode first = readTlv(data, node.valueStart, node.valueStart + node.valueLen);
                if (first != null && first.tag == 0x02 && !first.constructed
                        && first.valueLen >= 1 && first.valueLen <= 2) {
                    int fieldId = 0;
                    for (int i = 0; i < first.valueLen; i++) {
                        fieldId = (fieldId << 8) | (data[first.valueStart + i] & 0xFF);
                    }
                    TlvNode second = readTlv(data, first.nextOffset, node.valueStart + node.valueLen);
                    if (second != null && !second.constructed && isStringTag(second.tag)) {
                        String val = new String(data, second.valueStart, second.valueLen, StandardCharsets.UTF_8).trim();
                        if (!val.isEmpty() && !fields.containsKey(fieldId)) {
                            fields.put(fieldId, val);
                        }
                        continue;
                    }
                }
            }

            if (node.constructed && node.valueLen > 0) {
                walk(data, node.valueStart, node.valueStart + node.valueLen, fields);
            }
        }
    }

    public static String normalizeDate(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.isEmpty()) return "";
        String digits = s.replaceAll("[^0-9]", "");
        if (digits.length() == 8) {
            // Giả định ddMMyyyy (chuẩn VN)
            return digits.substring(0, 2) + "/" + digits.substring(2, 4) + "/" + digits.substring(4, 8);
        }
        return s;
    }

    public static Dg13Info parse(byte[] rawBytes) {
        Dg13Info info = new Dg13Info();
        if (rawBytes == null || rawBytes.length == 0) return info;

        Map<Integer, String> fields = new HashMap<>();
        walk(rawBytes, 0, rawBytes.length, fields);

        info.cccd = fields.getOrDefault(1, "");
        info.fullName = fields.getOrDefault(2, "");
        info.dateOfBirth = fields.getOrDefault(3, "");
        info.gender = fields.getOrDefault(4, "");
        info.placeOfOrigin = fields.getOrDefault(8, "");
        info.residenceAddress = fields.getOrDefault(9, "");
        info.issueDate = fields.getOrDefault(11, "");
        info.expiryDate = fields.getOrDefault(12, "");
        info.oldCmnd = fields.getOrDefault(15, "");

        // Nếu địa chỉ thường trú (9) trống nhưng có quê quán (8) trên một số mẫu thẻ đặc biệt
        if (info.residenceAddress.isEmpty() && !info.placeOfOrigin.isEmpty()) {
            info.residenceAddress = info.placeOfOrigin;
        }
        return info;
    }
}
