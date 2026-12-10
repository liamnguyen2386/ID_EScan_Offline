# ID EScan Offline — Quét CCCD lưu trên thiết bị, Xuất Excel & Đồng bộ LAN nội bộ

Ứng dụng quét mã QR Căn cước công dân (CCCD) Việt Nam hoạt động hoàn toàn độc lập, **không dùng Google Apps Script, Google Sheets hay Google Drive**.

## Tính năng chính
- **Mở lên quét ngay**: không cần đăng nhập OTP hay kết nối Internet.
- **Lưu trữ cục bộ trên thiết bị**: tự động chống trùng lặp, lọc theo ngày, tìm kiếm không dấu, xem chi tiết 7 trường CCCD, xóa từng bản ghi hoặc xóa theo ngày/toàn bộ.
- **Xuất Excel (`.xlsx`) ngoại tuyến**: 9 cột (`STT`, `Thời gian quét`, `Số CCCD`, `Số CMND cũ`, `Họ và tên`, `Ngày sinh`, `Giới tính`, `Địa chỉ thường trú`, `Ngày cấp`), giữ nguyên số `0` ở đầu và định dạng ngày `dd/MM/yyyy`.
- **Đồng bộ nội bộ qua Wi-Fi LAN không cần cài đặt (Zero-Install)**: chạy 1 tệp `ID-EScan-Server.exe` duy nhất trên máy tính công ty (không cần quyền Admin, không cần cài Node/Python/Docker).

## Hướng dẫn đồng bộ nhiều thiết bị trong mạng nội bộ (LAN)
1. Vào tab **Actions** trên GitHub → chọn bản build mới nhất → tải về:
   - `ID-EScan-apk` (`ID-EScan.apk`) để cài lên các điện thoại Android.
   - `ID-EScan-Server-Windows` (`ID-EScan-Server.exe`) về máy tính công ty (có thể đặt ở Desktop hoặc Documents).
2. Trên máy tính công ty, **nhấp đúp chạy `ID-EScan-Server.exe`** (không cần cài đặt). Trình duyệt sẽ tự mở trang **Trạm đồng bộ nội bộ (LAN)** kèm **mã QR kết nối** và **mã PIN 6 số**.
3. Trên mỗi điện thoại (cùng Wi-Fi công ty): mở **ID EScan** → bấm **Scan QR** và quét mã QR hiển thị trên màn hình máy tính (hoặc bấm nút **Đồng bộ LAN ⚙** ở đầu màn hình để nhập địa chỉ + mã PIN).
4. Từ lúc đó, các điện thoại sẽ tự động đồng bộ 2 chiều, chống trùng xuyên thiết bị; nếu mất Wi-Fi tạm thời vẫn quét và lưu bình thường trên máy rồi tự đồng bộ lại khi có mạng. Trên máy tính có thể bấm **Xuất Excel (.xlsx)** bất kỳ lúc nào.

> **Lưu ý về Tường lửa Windows (Firewall) trên máy công ty bị hạn chế quyền**:
> Nếu máy tính công ty chặn cổng kết nối đến từ Wi-Fi và tài khoản không có quyền Admin để bấm *Allow* trên Windows Firewall, bạn vẫn có thể bấm **Sao lưu JSON** trên từng điện thoại rồi gửi tệp vào nút **Nhập / Gộp JSON** trên trang quản lý của `ID-EScan-Server.exe` (tự động lọc trùng CCCD và xuất 1 file Excel tổng), hoặc nhờ bộ phận IT cho phép 1 cổng nội bộ (`8787`) cho `ID-EScan-Server.exe`.
