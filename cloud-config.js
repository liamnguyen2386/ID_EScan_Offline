// ID Scan — Cấu hình mặc định cho đăng nhập Google (Drive AppData + Gmail OTP)
// và Microsoft (OneDrive AppRoot + Graph Mail OTP).
// Bạn có thể điền sẵn Client ID tại đây (nếu tự build/deploy) HOẶC nhập trực tiếp
// ngay trong ứng dụng tại mục "Đăng nhập -> Cấu hình Client ID (Google / Microsoft)".
window.IDCloudConfig = {
  googleClientId: '171745911134-6bmrp2a9j71f9b4uigbbmduq7n4794p3.apps.googleusercontent.com',
  microsoftClientId: '',
  // Địa chỉ Web App (GitHub Pages) làm cầu nối OAuth cho ứng dụng Android APK
  webAppUrl: 'https://liamnguyen2386.github.io/ID_EScan_Offline/',
  mobileCallbackBridge: 'https://liamnguyen2386.github.io/ID_EScan_Offline/oauth-callback.html',
  mobileCustomScheme: 'com.coolermaster.idescan://oauth'
};
