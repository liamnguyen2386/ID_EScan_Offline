# ID EScan Offline — Quét CCCD (Android APK & iPhone Web App), lưu trên thiết bị & xuất Excel

Ứng dụng quét Căn cước / Căn cước công dân (CCCD) Việt Nam hoạt động **100% ngoại tuyến trên thiết bị**, không dùng Google Apps Script, Google Sheets, Google Drive và không đồng bộ qua mạng.

## Sử dụng trên iPhone (Web App / PWA)
- Mở bằng **Safari** trên iPhone tại địa chỉ: `https://liamnguyen2386.github.io/ID_EScan_Offline/`
- Bấm nút **Chia sẻ (↑)** ở thanh dưới Safari → chọn **Thêm vào Màn hình chính** để dùng toàn màn hình như ứng dụng thật.
- Sau lần mở đầu tiên, toàn bộ ứng dụng và bộ đọc QR `ZXing-WASM` được lưu sẵn trong máy để quét và xuất Excel **hoàn toàn ngoại tuyến**.
- Hỗ trợ **Zoom ROI kỹ thuật số (1× / 1.5× / 2× / 3×)**, nút **Chụp ảnh bằng Camera iPhone** cho thẻ QR rất nhỏ/mờ, và **Bảng chia sẻ gốc của iOS** để lưu file `.xlsx` vào Tệp (Files) hoặc gửi qua Zalo / AirDrop / Mail.

## Sử dụng trên Android (APK)
- **Quét mã QR gốc Android (CameraX + Google ML Kit Barcode + Auto-Zoom)**: tự động phát hiện và phóng to khi mã QR nhỏ/xa, hỗ trợ đèn flash, chạm lấy nét và quét liên tục nhiều thẻ.
- **Scan NFC (Đọc Chip NFC thẻ CCCD 100% ngoại tuyến)**: nhập nhanh **6 số cuối Số Căn cước (mã CAN)** in mặt trước thẻ → áp sát thẻ vào mặt lưng điện thoại ~1 giây để đọc trực tiếp **EF_DG13 + EF_DG1** qua giao thức PACE (kèm tùy chọn khóa BAC dự phòng), trích xuất đầy đủ tiếng Việt có dấu.

## Lưu trữ, Nhập & Xuất dữ liệu (chung cho Android & iPhone)
- **Lưu trữ cục bộ & nhập bổ sung**: tự động chống trùng lặp, lọc theo tháng (`MM.YYYY`) hoặc theo ngày, tìm kiếm tiếng Việt không dấu; chạm vào bản ghi để nhập bổ sung **Số điện thoại**, **Tình trạng hôn nhân** (`Độc thân` / `Đã kết hôn`), **Nhà thầu**, **Ghi chú** (nhấn **Lưu thông tin** tự động thu gọn; nút **Xóa** nằm gọn cùng hàng ở góc phải).
- **Nhập dữ liệu (`.xlsx`)**: nhập & đồng bộ dữ liệu từ file Excel các ngày/tháng cũ hoặc xuất từ máy khác (Android ↔ iPhone), tự động lọc trùng theo Số Căn cước và gộp bổ sung các trường còn thiếu.
- **Xuất dữ liệu (`.xlsx`) 13 cột A→M chia sheet theo từng tháng `MM.YYYY`**: chọn xuất theo **Ngày / Tháng / Năm / Tất cả**; mỗi tháng lưu riêng 1 sheet đặt tên `MM.YYYY` theo thứ tự **mới nhất bên trái → cũ dần về bên phải**; đủ 13 cột (`STT`, `Số Căn cước`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`, `Số điện thoại`, `Tình trạng hôn nhân`, `Số CMND`, `Nhà thầu`, `Ghi chú`, `Thời gian quét`), giữ nguyên số `0` ở đầu và ngày `dd/MM/yyyy`.
