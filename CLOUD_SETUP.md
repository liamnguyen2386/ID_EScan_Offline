# Cấu hình Google OAuth cho ID Scan

**ID Scan** sao lưu dự phòng bằng cơ chế **`AES-256-GCM + OTP + PIN`** trực tiếp lên thư mục ẩn riêng **`Google Drive (appDataFolder)`** của người dùng, không qua máy chủ trung gian.

Google Client ID hiện đã được tích hợp sẵn trong [`cloud-config.js`](cloud-config.js). Nếu cần kiểm tra hoặc tạo lại trên [Google Cloud Console](https://console.cloud.google.com/):

1. Bật 2 API trong **APIs & Services → Library**:
   - **Google Drive API**
   - **Gmail API** (gửi mã xác minh OTP 6 chữ số về Gmail vừa đăng nhập)
2. Trong **Google Auth Platform / OAuth consent screen**:
   - Scopes: `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive.appdata`, `https://www.googleapis.com/auth/gmail.send`
   - Thêm các email sử dụng vào **Test users** (khi chưa Publish rộng rãi).
3. Trong **Clients / Credentials → OAuth client ID (Web application)**:
   - **Authorized JavaScript origins**:
     ```
     https://liamnguyen2386.github.io
     ```
   - **Authorized redirect URIs**:
     ```
     https://liamnguyen2386.github.io/ID_EScan_Offline/
     https://liamnguyen2386.github.io/ID_EScan_Offline/oauth-callback.html
     ```
