# ID Scan — Quét CCCD (Android APK & iPhone Web App), xuất Excel & sao lưu mã hóa Zero-Knowledge

Ứng dụng quét Căn cước / Căn cước công dân (CCCD) Việt Nam hoạt động **ưu tiên ngoại tuyến trên thiết bị (offline-first)**, đồng thời hỗ trợ **đăng nhập Google / Microsoft + xác minh OTP Email + tự động sao lưu mã hóa Zero-Knowledge (AES-256-GCM)** lên **Google Drive (`appDataFolder`)** hoặc **OneDrive (`AppRoot`)** mỗi khi có dữ liệu mới.

## Sử dụng trên iPhone (Web App / PWA)
- Mở bằng **Safari** trên iPhone tại địa chỉ: `https://liamnguyen2386.github.io/ID_EScan_Offline/`
- Bấm nút **Chia sẻ (↑)** ở thanh dưới Safari → chọn **Thêm vào Màn hình chính** để dùng toàn màn hình như ứng dụng thật.
- Toàn bộ ứng dụng và bộ đọc QR `ZXing-WASM` được lưu sẵn trên máy để quét và xuất Excel **hoàn toàn ngoại tuyến**.
- Hỗ trợ **Zoom ROI kỹ thuật số (1× / 1.5× / 2× / 3×)**, nút **Chụp ảnh bằng Camera iPhone** cho thẻ QR rất nhỏ/mờ, và **Bảng chia sẻ gốc của iOS** để lưu file `.xlsx` vào Tệp (Files) hoặc gửi qua Zalo / AirDrop / Mail.

## Sử dụng trên Android (`ID-Scan.apk`)
- **Quét mã QR gốc Android (CameraX + Google ML Kit Barcode + Auto-Zoom)**: tự động phát hiện và phóng to khi mã QR nhỏ/xa, hỗ trợ đèn flash, chạm lấy nét và quét liên tục nhiều thẻ.
- **Scan NFC (Đọc Chip NFC thẻ CCCD 100% ngoại tuyến)**: nhập nhanh **6 số cuối Số Căn cước (mã CAN)** in mặt trước thẻ → áp sát thẻ vào mặt lưng điện thoại ~1 giây để đọc trực tiếp **EF_DG13 + EF_DG1** qua giao thức PACE (kèm tùy chọn khóa BAC dự phòng), trích xuất đầy đủ tiếng Việt có dấu.

## Đăng nhập Google / Microsoft & Tự động sao lưu Zero-Knowledge E2EE
- **Xác thực 2 lớp**: Đăng nhập bằng tài khoản **Google** hoặc **Microsoft**, sau đó hệ thống tự động gửi **mã xác minh OTP 6 chữ số** về chính email của tài khoản đó.
- **Lưu trữ riêng tư (Phương án B)**: Bản sao lưu mã hóa được lưu trong thư mục ẩn riêng của ứng dụng trên **Google Drive (`appDataFolder`)** hoặc **OneDrive (`AppRoot`)** của chính người dùng — không đi qua máy chủ trung gian.
- **Mã hóa Zero-Knowledge Split-Key (Mức 2)**:
  - Khóa `AES-256-GCM` được sinh trực tiếp trên thiết bị từ **Mã PIN khôi phục riêng** (`PBKDF2-SHA256`, 210.000 vòng) kết hợp **Khóa bí mật tài khoản 256-bit** (`HKDF-SHA256`) và ngữ cảnh tài khoản (`AAD = provider|email`).
  - Ngay cả khi gửi file sao lưu kèm Mã PIN sang tài khoản Google/Microsoft khác, hoặc khi nhà cung cấp đám mây bị xâm nhập, đều **không thể giải mã** dữ liệu CCCD.
- **Tự động sao lưu mỗi khi có dữ liệu mới**: Tự động mã hóa & đồng bộ ngầm mỗi khi quét QR/NFC mới, cập nhật thông tin bổ sung, nhập `.xlsx` hoặc xóa bản ghi; nếu đang mất mạng sẽ tự hàng đợi và đồng bộ ngay khi có mạng trở lại.
- Xem hướng dẫn tạo Client ID (3 phút) tại [`CLOUD_SETUP.md`](CLOUD_SETUP.md).

## Lưu trữ, Nhập & Xuất dữ liệu Excel (chung cho Android & iPhone)
- **Lưu trữ cục bộ & nhập bổ sung**: tự động chống trùng lặp, lọc theo tháng (`MM.YYYY`) hoặc theo ngày, tìm kiếm tiếng Việt không dấu; chạm vào bản ghi để nhập bổ sung **Số điện thoại**, **Tình trạng hôn nhân** (`Độc thân` / `Đã kết hôn`), **Nhà thầu**, **Ghi chú** (nhấn **Lưu thông tin** tự động thu gọn; nút **Xóa** nằm gọn cùng hàng ở góc phải).
- **Nhập dữ liệu (`.xlsx`)**: nhập & đồng bộ dữ liệu từ file Excel các ngày/tháng cũ hoặc xuất từ máy khác (Android ↔ iPhone), tự động lọc trùng theo Số Căn cước và gộp bổ sung các trường còn thiếu.
- **Xuất dữ liệu (`.xlsx`) 13 cột A→M chia sheet theo từng tháng `MM.YYYY`**: chọn xuất theo **Ngày / Tháng / Năm / Tất cả**; mỗi tháng lưu riêng 1 sheet đặt tên `MM.YYYY` theo thứ tự **mới nhất bên trái → cũ dần về bên phải**; đủ 13 cột (`STT`, `Số Căn cước`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`, `Số điện thoại`, `Tình trạng hôn nhân`, `Số CMND`, `Nhà thầu`, `Ghi chú`, `Thời gian quét`), giữ nguyên số `0` ở đầu và ngày `dd/MM/yyyy`.
