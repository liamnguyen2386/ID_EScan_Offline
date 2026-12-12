# Hướng dẫn cấu hình đăng nhập Google & Microsoft cho ID Scan

**ID Scan** hoạt động theo kiến trúc **không cần máy chủ riêng (serverless)**: dữ liệu được mã hóa **Zero-Knowledge (AES-256-GCM + OTP Email + Mã PIN riêng)** ngay trên thiết bị rồi tự động sao lưu vào thư mục ẩn riêng của ứng dụng trên **Google Drive (`appDataFolder`)** hoặc **OneDrive (`AppRoot`)**.

Để kích hoạt nút **Đăng nhập bằng Google** hoặc **Đăng nhập bằng Microsoft**, bạn chỉ cần tạo **Client ID** miễn phí 1 lần (khoảng 3 phút) rồi nhập vào ứng dụng (hoặc dán sẵn vào `cloud-config.js`).

---

## 1. Cấu hình Google (Google Drive `appDataFolder` + Gmail OTP)

1. Mở [Google Cloud Console](https://console.cloud.google.com/) → tạo Project mới (ví dụ: `ID Scan`).
2. Vào **APIs & Services → Library**, tìm và bấm **Enable** 2 API sau:
   - **Google Drive API**
   - **Gmail API** (dùng để gửi mã xác minh OTP 6 chữ số về chính email tài khoản vừa đăng nhập)
3. Vào **Google Auth Platform / OAuth consent screen**:
   - Chọn **External** → điền tên ứng dụng `ID Scan`.
   - Mục **Scopes**, thêm:
     - `openid`, `email`, `profile`
     - `https://www.googleapis.com/auth/drive.appdata`
     - `https://www.googleapis.com/auth/gmail.send`
   - Mục **Test users**: thêm các địa chỉ Gmail sẽ sử dụng (khi chưa Publish rộng rãi).
4. Vào **Clients / Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins**:
     ```
     https://liamnguyen2386.github.io
     ```
   - **Authorized redirect URIs** (thêm cả 2 dòng để dùng chung cho iPhone Web App & Android APK):
     ```
     https://liamnguyen2386.github.io/ID_EScan_Offline/
     https://liamnguyen2386.github.io/ID_EScan_Offline/oauth-callback.html
     ```
5. Copy **Client ID** (dạng `xxxx.apps.googleusercontent.com`).

---

## 2. Cấu hình Microsoft (OneDrive `AppRoot` + Graph Mail OTP)

> **Lưu ý nếu dùng tài khoản Microsoft cá nhân (`@outlook.com` / `@hotmail.com`) bị lỗi `Selected user account does not exist in tenant 'Microsoft Services'`:**
> Tài khoản cá nhân chưa từng đăng ký Azure sẽ không có thư mục Entra ID riêng để mở `portal.azure.com`. Để tạo Client ID:
> - **Cách A**: Mở trình duyệt ẩn danh (Incognito/InPrivate) → vào [https://azure.microsoft.com/en-us/free/](https://azure.microsoft.com/en-us/free/) → bấm **Try Azure for free** để tạo tenant Entra ID riêng miễn phí cho chính tài khoản cá nhân đó (Azure yêu cầu xác minh SĐT/thẻ để chống spam, không tính phí khi chỉ dùng App Registration), sau đó mở lại `https://portal.azure.com`.
> - **Cách B**: Nếu có tài khoản tổ chức/trường học có quyền tạo App trên [https://entra.microsoft.com](https://entra.microsoft.com), tạo 1 App duy nhất chọn **"Accounts in any organizational directory and personal Microsoft accounts"** → sau đó mọi tài khoản Microsoft cá nhân đều đăng nhập vào ID Scan được.

1. Mở [Microsoft Entra admin center / Azure Portal → App registrations](https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) → bấm **New registration**.
2. Điền tên: `ID Scan`.
3. **Supported account types**: chọn **Accounts in any organizational directory and personal Microsoft accounts** (hỗ trợ cả tài khoản công ty Microsoft 365 lẫn Outlook/Hotmail cá nhân).
4. **Redirect URI**: chọn nền tảng **Single-page application (SPA)** và thêm lần lượt 2 URL:
   ```
   https://liamnguyen2386.github.io/ID_EScan_Offline/
   https://liamnguyen2386.github.io/ID_EScan_Offline/oauth-callback.html
   ```
5. Vào mục **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, chọn:
   - `openid`, `profile`, `email`, `offline_access`
   - `User.Read`
   - `Files.ReadWrite.AppFolder`
   - `Mail.Send` (dùng để gửi mã xác minh OTP 6 số về email tài khoản)
6. Vào **Overview**, copy **Application (client) ID** (dạng `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).
   - *Lưu ý*: Microsoft SPA dùng chuẩn **PKCE** nên **không cần Client Secret** và tự động gia hạn phiên (`offline_access`) mượt mà.

---

## 3. Nhập Client ID vào ứng dụng ID Scan

Có 2 cách:
- **Cách 1 (Nhanh nhất — không cần build lại)**: Mở **ID Scan** → bấm **Đăng nhập** → mở mục **Cấu hình Client ID (Google / Microsoft)** → dán Client ID → bấm **Lưu cấu hình Client ID**.
- **Cách 2 (Cố định sẵn cho mọi thiết bị)**: Mở file [`cloud-config.js`](cloud-config.js), điền `googleClientId` và/hoặc `microsoftClientId`, rồi commit & push lên nhánh `main` (GitHub Actions sẽ tự động cập nhật cả **Web App iPhone** và file **`ID-Scan.apk`**).
