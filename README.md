# ID EScan Offline — Quét CCCD độ nhạy cao, lưu trên thiết bị & xuất Excel

Ứng dụng quét mã QR Căn cước công dân (CCCD) Việt Nam hoạt động **100% ngoại tuyến trên thiết bị**, không dùng Google Apps Script, Google Sheets, Google Drive và không đồng bộ qua mạng.

## Tính năng chính
- **Quét QR trực tiếp thời gian thực (độ nhạy cao)**:
  - Mở camera trực tiếp toàn màn hình (HD 1080p), tự động lấy nét liên tục (chạm màn hình để lấy nét lại).
  - **Tự động zoom quang/số (~2×)** với nút chuyển nhanh `1×` / `2×` / `3×` giúp đọc sắc nét mã QR nhỏ và dày đặc trên thẻ CCCD mà không cần dí sát gây mờ.
  - Hỗ trợ **đèn flash**, **quét liên tục nhiều thẻ không cần thoát camera**, và nút **chụp ảnh nét cao** dự phòng cho thẻ bị mờ/xước.
  - Đóng gói sẵn bộ đọc **ZXing-C++ WebAssembly (`zxing-wasm`)** ngay trong APK (chạy ngoại tuyến hoàn toàn) kết hợp bộ đọc phần cứng `BarcodeDetector`, cắt vùng trung tâm (ROI) và lọc tăng tương phản + làm nét chống lóa.
- **Lưu trữ cục bộ & nhập bổ sung trên thiết bị**: tự động chống trùng lặp, lọc theo ngày, tìm kiếm tiếng Việt không dấu (CCCD, họ tên, số điện thoại, nhà thầu, ghi chú...), chạm vào bản ghi để xem chi tiết và nhập bổ sung **Số điện thoại**, **Tình trạng hôn nhân** (`Độc thân` / `Đã kết hôn`), **Nhà thầu**, **Ghi chú**, xóa từng bản ghi hoặc xóa theo ngày/toàn bộ.
- **Xuất Excel (`.xlsx`) ngoại tuyến**: 13 cột theo thứ tự A→M (`STT`, `Số Căn cước`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`, `Số điện thoại`, `Tình trạng hôn nhân`, `Số CMND`, `Nhà thầu`, `Ghi chú`, `Thời gian quét`), định dạng văn bản giữ nguyên số `0` ở đầu cho `Số Căn cước`, `Số điện thoại`, `Số CMND` và định dạng ngày `dd/MM/yyyy`.
