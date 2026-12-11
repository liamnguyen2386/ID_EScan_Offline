# ID EScan Offline — Quét CCCD Native (QR Auto-Zoom + Chip NFC), lưu trên thiết bị & xuất Excel

Ứng dụng quét Căn cước / Căn cước công dân (CCCD) Việt Nam hoạt động **100% ngoại tuyến trên thiết bị**, không dùng Google Apps Script, Google Sheets, Google Drive và không đồng bộ qua mạng.

## Tính năng chính
- **Quét mã QR gốc Android (CameraX + Google ML Kit Barcode + Auto-Zoom)**:
  - Chạy trực tiếp ở lớp native Android (mô hình ML Kit đóng gói sẵn ngoại tuyến trong APK), tự động phát hiện và **tự phóng to (Auto-Zoom)** khi mã QR trên thẻ CCCD nhỏ hoặc ở xa.
  - Hỗ trợ **đèn flash**, **chạm lấy nét**, **nút chọn nhanh Auto / 1× / 1.5× / 2× / 3×**, và **quét liên tục nhiều thẻ không cần thoát camera**.
  - Khi chạy trên trình duyệt web/PWA, tự động dự phòng bằng bộ đọc `ZXing-WASM` đóng gói sẵn ngoại tuyến.
- **Đọc Chip NFC thẻ CCCD (MRZ → Chip NFC ISO-DEP, 100% ngoại tuyến)**:
  - Dành cho trường hợp mã QR quá nhỏ, mờ hoặc trầy xước không đọc được.
  - **Bước 1**: Quét nhanh 3 dòng mã MRZ ở mặt sau thẻ bằng CameraX + ML Kit OCR (đóng gói ngoại tuyến, tự kiểm chứng checksum ICAO 9303) hoặc nhập tay khóa mở chip.
  - **Bước 2**: Áp sát thẻ vào mặt lưng điện thoại ~1 giây để đọc trực tiếp tệp **EF_DG13 + EF_DG1** trong chip (hỗ trợ BAC/PACE), trích xuất **đầy đủ tiếng Việt có dấu** (`Số Căn cước`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`, `Số CMND cũ`).
  - Hỗ trợ nút **Lưu tạm từ MRZ** dự phòng nếu thiết bị không có cảm biến NFC.
- **Lưu trữ cục bộ & nhập bổ sung trên thiết bị**: tự động chống trùng lặp (đồng bộ giữa QR và NFC), lọc theo ngày, tìm kiếm tiếng Việt không dấu (CCCD, họ tên, số điện thoại, nhà thầu, ghi chú...), chạm vào bản ghi để xem chi tiết và nhập bổ sung **Số điện thoại**, **Tình trạng hôn nhân** (`Độc thân` / `Đã kết hôn`), **Nhà thầu**, **Ghi chú**.
- **Xuất Excel (`.xlsx`) ngoại tuyến**: 13 cột theo thứ tự A→M (`STT`, `Số Căn cước`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`, `Số điện thoại`, `Tình trạng hôn nhân`, `Số CMND`, `Nhà thầu`, `Ghi chú`, `Thời gian quét`), định dạng văn bản giữ nguyên số `0` ở đầu cho `Số Căn cước`, `Số điện thoại`, `Số CMND` và định dạng ngày `dd/MM/yyyy`.
