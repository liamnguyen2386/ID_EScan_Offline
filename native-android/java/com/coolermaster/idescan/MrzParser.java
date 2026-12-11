package com.coolermaster.idescan;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;

/**
 * Bộ phân tích & kiểm chứng mã MRZ chuẩn ICAO 9303 TD1 (3 dòng × 30 ký tự)
 * ở mặt sau thẻ Căn cước / CCCD gắn chip Việt Nam.
 */
public final class MrzParser {

    public static final class MrzResult {
        public final String docNumber;       // 9 chữ số dùng cho khóa BAC/PACE (9 số cuối CCCD)
        public final String cccd12;          // Số Căn cước 12 chữ số (nếu có trong dòng 1)
        public final String dobYymmdd;       // YYMMDD cho khóa BAC/PACE
        public final String doeYymmdd;       // YYMMDD cho khóa BAC/PACE
        public final String dobFormatted;    // dd/MM/yyyy
        public final String genderVN;        // "Nam" | "Nữ" | ""
        public final String fullNameNoAccent;// Họ tên không dấu từ dòng 3 MRZ

        public MrzResult(
                String docNumber,
                String cccd12,
                String dobYymmdd,
                String doeYymmdd,
                String dobFormatted,
                String genderVN,
                String fullNameNoAccent
        ) {
            this.docNumber = docNumber;
            this.cccd12 = cccd12;
            this.dobYymmdd = dobYymmdd;
            this.doeYymmdd = doeYymmdd;
            this.dobFormatted = dobFormatted;
            this.genderVN = genderVN;
            this.fullNameNoAccent = fullNameNoAccent;
        }
    }

    private MrzParser() {}

    /** Tính chữ số kiểm tra chuẩn ICAO 9303 (trọng số 7-3-1 lặp lại, mod 10). */
    public static int computeCheckDigit(String s) {
        if (s == null) return -1;
        int[] weights = {7, 3, 1};
        int sum = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            int v;
            if (c >= '0' && c <= '9') {
                v = c - '0';
            } else if (c >= 'A' && c <= 'Z') {
                v = c - 'A' + 10;
            } else if (c == '<') {
                v = 0;
            } else {
                return -1;
            }
            sum += v * weights[i % 3];
        }
        return sum % 10;
    }

    public static boolean checkDigitMatches(String data, char checkChar) {
        if (checkChar < '0' || checkChar > '9') return false;
        return computeCheckDigit(data) == (checkChar - '0');
    }

    private static char fixDigit(char c) {
        switch (c) {
            case 'O': case 'Q': case 'D': return '0';
            case 'I': case 'L': case '|': case '!': return '1';
            case 'Z': return '2';
            case 'S': return '5';
            case 'G': return '6';
            case 'B': return '8';
            default: return c;
        }
    }

    private static String fixDigits(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            sb.append(fixDigit(s.charAt(i)));
        }
        return sb.toString();
    }

    private static String cleanOcrLine(String raw) {
        if (raw == null) return "";
        String up = raw.toUpperCase()
                .replace('«', '<')
                .replace('‹', '<')
                .replace('>', '<')
                .replace(' ', '\0')
                .replace("\0", "")
                .replace("\t", "")
                .replace("\r", "");
        StringBuilder sb = new StringBuilder(up.length());
        for (int i = 0; i < up.length(); i++) {
            char c = up.charAt(i);
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '<') {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static boolean isValidYymmdd(String yymmdd) {
        if (yymmdd == null || yymmdd.length() != 6) return false;
        for (int i = 0; i < 6; i++) {
            char c = yymmdd.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        int mm = Integer.parseInt(yymmdd.substring(2, 4));
        int dd = Integer.parseInt(yymmdd.substring(4, 6));
        return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
    }

    private static boolean isAllDigits(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    public static String formatDobFromMrz(String dobYymmdd, String cccd12) {
        if (!isValidYymmdd(dobYymmdd)) return "";
        int yy = Integer.parseInt(dobYymmdd.substring(0, 2));
        String mm = dobYymmdd.substring(2, 4);
        String dd = dobYymmdd.substring(4, 6);
        int year;
        if (cccd12 != null && cccd12.length() == 12 && isAllDigits(cccd12)) {
            int centuryCode = cccd12.charAt(3) - '0';
            int centuryBase = 1900 + (centuryCode / 2) * 100;
            year = centuryBase + yy;
        } else {
            int curYy = Calendar.getInstance().get(Calendar.YEAR) % 100;
            year = (yy <= curYy ? 2000 : 1900) + yy;
        }
        return dd + "/" + mm + "/" + year;
    }

    private static String parseNameLine(String line) {
        if (line == null || line.length() < 6 || !line.contains("<<")) return "";
        // Sửa chữ số bị OCR đọc nhầm trong dòng họ tên
        StringBuilder norm = new StringBuilder(line.length());
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '0') c = 'O';
            else if (c == '1') c = 'I';
            else if (c == '5') c = 'S';
            else if (c == '8') c = 'B';
            if ((c >= 'A' && c <= 'Z') || c == '<') norm.append(c);
        }
        String s = norm.toString().replaceAll("<+$", "");
        String[] parts = s.split("<<", 2);
        String surname = parts[0].replace('<', ' ').replaceAll("\\s+", " ").trim();
        String given = parts.length > 1
                ? parts[1].replace('<', ' ').replaceAll("\\s+", " ").trim()
                : "";
        if (surname.isEmpty() && given.isEmpty()) return "";
        if (given.isEmpty()) return surname;
        if (surname.isEmpty()) return given;
        return surname + " " + given;
    }

    /**
     * Trích xuất và xác thực mã MRZ từ toàn bộ văn bản OCR.
     * Trả về null nếu chưa đủ 2 dòng khóa hợp lệ hoặc sai chữ số kiểm tra checksum.
     */
    public static MrzResult parse(String ocrText) {
        if (ocrText == null || ocrText.trim().isEmpty()) return null;

        String[] rawLines = ocrText.split("\\r?\\n");
        List<String> lines = new ArrayList<>();
        for (String r : rawLines) {
            String cleaned = cleanOcrLine(r);
            if (cleaned.length() >= 15) {
                lines.add(cleaned);
            }
        }
        if (lines.size() < 2) return null;

        // 1. Tìm Dòng 1 TD1: IDVNM + 9 số doc + 1 check digit + (12 số CCCD)
        String docNumber = null;
        String cccd12 = "";
        int line1Idx = -1;

        for (int i = 0; i < lines.size(); i++) {
            String l = lines.get(i);
            if (l.length() < 26 || l.length() > 34) continue;

            // Tìm vị trí bắt đầu "ID" / "I<" + mã quốc gia 3 chữ (VNM hoặc gần đúng)
            int start = -1;
            int idxVnm = l.indexOf("VNM");
            if (idxVnm >= 2 && idxVnm <= 4) {
                start = idxVnm - 2;
            } else if ((l.startsWith("ID") || l.startsWith("I<") || l.startsWith("1D") || l.startsWith("I0"))
                    && l.length() >= 28) {
                start = 0;
            }
            if (start < 0 || start + 15 > l.length()) continue;

            String candDoc = fixDigits(l.substring(start + 5, start + 14));
            char candCheck = fixDigit(l.charAt(start + 14));
            if (!isAllDigits(candDoc) || !checkDigitMatches(candDoc, candCheck)) continue;

            String candCccd = "";
            if (start + 27 <= l.length()) {
                String maybe12 = fixDigits(l.substring(start + 15, start + 27));
                if (isAllDigits(maybe12) && maybe12.endsWith(candDoc)) {
                    candCccd = maybe12;
                }
            }
            docNumber = candDoc;
            cccd12 = candCccd;
            line1Idx = i;
            break;
        }

        if (docNumber == null) return null;

        // 2. Tìm Dòng 2 TD1: YYMMDD + check + M/F/< + YYMMDD + check
        String dobYymmdd = null;
        String doeYymmdd = null;
        String genderVN = "";
        int line2Idx = -1;

        for (int i = 0; i < lines.size(); i++) {
            if (i == line1Idx) continue;
            String l = lines.get(i);
            if (l.length() < 18 || l.length() > 34) continue;

            int maxOffset = Math.min(3, l.length() - 15);
            for (int off = 0; off <= maxOffset; off++) {
                String candDob = fixDigits(l.substring(off, off + 6));
                char dobCheck = fixDigit(l.charAt(off + 6));
                char sexChar = l.charAt(off + 7);
                String candDoe = fixDigits(l.substring(off + 8, off + 14));
                char doeCheck = fixDigit(l.charAt(off + 14));

                if (!isValidYymmdd(candDob) || !isValidYymmdd(candDoe)) continue;
                if (!checkDigitMatches(candDob, dobCheck)) continue;
                if (!checkDigitMatches(candDoe, doeCheck)) continue;
                if (sexChar != 'M' && sexChar != 'F' && sexChar != '<') continue;

                dobYymmdd = candDob;
                doeYymmdd = candDoe;
                genderVN = (sexChar == 'M') ? "Nam" : ((sexChar == 'F') ? "Nữ" : "");
                line2Idx = i;
                break;
            }
            if (dobYymmdd != null) break;
        }

        if (dobYymmdd == null || doeYymmdd == null) return null;

        // 3. Tìm Dòng 3 TD1 (Họ và tên không dấu, phân tách bằng "<<")
        String fullName = "";
        for (int i = Math.max(0, line2Idx + 1); i < lines.size(); i++) {
            if (i == line1Idx || i == line2Idx) continue;
            String candidate = parseNameLine(lines.get(i));
            if (!candidate.isEmpty()) {
                fullName = candidate;
                break;
            }
        }
        if (fullName.isEmpty()) {
            for (int i = 0; i < lines.size(); i++) {
                if (i == line1Idx || i == line2Idx) continue;
                String candidate = parseNameLine(lines.get(i));
                if (!candidate.isEmpty()) {
                    fullName = candidate;
                    break;
                }
            }
        }

        String dobFormatted = formatDobFromMrz(dobYymmdd, cccd12);
        return new MrzResult(docNumber, cccd12, dobYymmdd, doeYymmdd, dobFormatted, genderVN, fullName);
    }

    /** Chuyển ngày dd/MM/yyyy hoặc ddMMyyyy thành YYMMDD cho khóa BAC/PACE khi nhập tay. */
    public static String dateToYymmdd(String input) {
        if (input == null) return null;
        String digits = input.replaceAll("[^0-9]", "");
        if (digits.length() == 8) {
            // ddMMyyyy -> YYMMDD
            String dd = digits.substring(0, 2);
            String mm = digits.substring(2, 4);
            String yy = digits.substring(6, 8);
            String res = yy + mm + dd;
            return isValidYymmdd(res) ? res : null;
        }
        if (digits.length() == 6 && isValidYymmdd(digits)) {
            return digits;
        }
        return null;
    }
}
