# ID EScan Offline — Quét CCCD độ nhạy cao, lưu trên thiết bị & xuất Excel

Ứng dụng quét mã QR Căn cước công dân (CCCD) Việt Nam hoạt động **100% ngoại tuyến trên thiết bị**, không dùng Google Apps Script, Google Sheets, Google Drive và không đồng bộ qua mạng.

## Tính năng chính
- **Quét QR trực tiếp thời gian thực (độ nhạy cao)**:
  - Mở camera trực tiếp toàn màn hình (HD 1080p), tự động lấy nét liên tục (chạm màn hình để lấy nét lại).
  - **Tự động zoom quang/số (~2×)** với nút chuyển nhanh `1×` / `2×` / `3×` giúp đọc sắc nét mã QR nhỏ và dày đặc trên thẻ CCCD mà không cần dí sát gây mờ.
  - Hỗ trợ **đèn flash**, **quét liên tục nhiều thẻ không cần thoát camera**, và nút **chụp ảnh nét cao** dự phòng cho thẻ bị mờ/xước.
  - Đóng gói sẵn bộ đọc **ZXing-C++ WebAssembly (`zxing-wasm`)** ngay trong APK (chạy ngoại tuyến hoàn toàn) kết hợp bộ đọc phần cứng `BarcodeDetector`, cắt vùng trung tâm (ROI) và lọc tăng tương phản + làm nét chống lóa.
- **Lưu trữ cục bộ trên thiết bị**: tự động chống trùng lặp, lọc theo ngày, tìm kiếm tiếng Việt không dấu, xem đủ 7 trường CCCD, xóa từng bản ghi hoặc xóa theo ngày/toàn bộ.
- **Xuất Excel (`.xlsx`) ngoại tuyến**: 9 cột (`STT`, `Thời gian quét`, `Số CCCD`, `Số CMND cũ`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`), định dạng văn bản giữ số `0` ở đầu và ngày `dd/MM/yyyy`.
