// ID Scan — Đăng nhập Google / Microsoft + Xác minh OTP qua Email + Sao lưu E2EE
// lên Google Drive (appDataFolder) hoặc OneDrive (AppRoot).
(function (root, factory) {
  const api = factory(
    root.IDCrypto || (typeof require === 'function' ? require('./crypto-backup.js') : null),
    root.IDCloudConfig || {}
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IDCloud = api;
})(typeof self !== 'undefined' ? self : this, function (IDCrypto, defaultConfig) {
  'use strict';

  const LS_CFG = 'idscan_cloud_cfg_v1';
  const LS_SESSION = 'idscan_cloud_session_v1';
  const LS_PENDING = 'idscan_oauth_pending_v1';

  const KEY_FILENAME = 'idscan_key.json';
  const BACKUP_FILENAME = 'idscan_backup.enc';

  const GOOGLE_SCOPES = [
    'openid',
    'email',
    'profile',
    'https://www.googleapis.com/auth/drive.appdata',
    'https://www.googleapis.com/auth/gmail.send'
  ].join(' ');

  const MICROSOFT_SCOPES = [
    'openid',
    'profile',
    'email',
    'offline_access',
    'User.Read',
    'Files.ReadWrite.AppFolder',
    'Mail.Send'
  ].join(' ');

  const OTP_TTL_MS = 5 * 60 * 1000;
  const OTP_RESEND_COOLDOWN_MS = 45 * 1000;
  const OTP_MAX_ATTEMPTS = 5;

  // Trạng thái nhạy cảm chỉ giữ trong RAM trong suốt phiên mở app
  let runtimePinMaterial = '';
  let runtimeOtp = null; // { hash, nonce, expiresAt, sentAt, attempts, email }
  let customFetch = null;

  function getFetch() {
    if (typeof customFetch === 'function') return customFetch;
    if (typeof fetch === 'function') return fetch.bind(globalThis);
    throw new Error('Môi trường hiện tại không hỗ trợ fetch().');
  }

  function setFetchImpl(fn) {
    customFetch = typeof fn === 'function' ? fn : null;
  }

  function storageGet(key) {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (e) { return null; }
  }

  function storageSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
    } catch (e) {}
  }

  function storageRemove(key) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
    } catch (e) {}
  }

  function isNativeCapacitor() {
    try {
      return Boolean(
        typeof window !== 'undefined' &&
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform()
      );
    } catch (e) { return false; }
  }

  function getCapacitorPlugin(name) {
    try {
      if (!isNativeCapacitor()) return null;
      const C = window.Capacitor;
      return (C.Plugins && C.Plugins[name]) || (C.registerPlugin ? C.registerPlugin(name) : null);
    } catch (e) { return null; }
  }

  function getWebRedirectUri() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin + window.location.pathname;
    }
    return (defaultConfig && defaultConfig.webAppUrl) || 'https://liamnguyen2386.github.io/ID_EScan_Offline/';
  }

  function getConfig() {
    let saved = {};
    try {
      const raw = storageGet(LS_CFG);
      if (raw) saved = JSON.parse(raw) || {};
    } catch (e) {}

    const base = Object.assign({
      googleClientId: '',
      microsoftClientId: '',
      webAppUrl: 'https://liamnguyen2386.github.io/ID_EScan_Offline/',
      mobileCallbackBridge: 'https://liamnguyen2386.github.io/ID_EScan_Offline/oauth-callback.html',
      mobileCustomScheme: 'com.coolermaster.idescan://oauth'
    }, defaultConfig || {});

    const savedGoogle = String((saved && saved.googleClientId) || '').trim();
    const savedMicrosoft = String((saved && saved.microsoftClientId) || '').trim();
    base.googleClientId = savedGoogle || String(base.googleClientId || '').trim();
    base.microsoftClientId = savedMicrosoft || String(base.microsoftClientId || '').trim();
    base.webRedirectUri = getWebRedirectUri();
    base.activeRedirectUri = isNativeCapacitor() ? base.mobileCallbackBridge : base.webRedirectUri;
    return base;
  }

  function saveConfig(partial) {
    const cur = getConfig();
    const next = {
      googleClientId: String(partial && partial.googleClientId != null ? partial.googleClientId : cur.googleClientId).trim(),
      microsoftClientId: String(partial && partial.microsoftClientId != null ? partial.microsoftClientId : cur.microsoftClientId).trim()
    };
    storageSet(LS_CFG, JSON.stringify(next));
    return getConfig();
  }

  function loadSession() {
    try {
      const raw = storageGet(LS_SESSION);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.provider || !s.email) return null;
      if (!runtimePinMaterial && s.rememberedPinMaterial) {
        runtimePinMaterial = String(s.rememberedPinMaterial);
      }
      return s;
    } catch (e) {
      return null;
    }
  }

  function saveSession(session) {
    if (!session) {
      storageRemove(LS_SESSION);
      return null;
    }
    storageSet(LS_SESSION, JSON.stringify(session));
    return session;
  }

  function hasActivePinMaterial(session) {
    const s = session || loadSession();
    return Boolean(runtimePinMaterial || (s && s.rememberedPinMaterial));
  }

  function getActivePinMaterial(session) {
    const s = session || loadSession();
    return runtimePinMaterial || (s && s.rememberedPinMaterial) || '';
  }

  function setActivePinMaterial(pinMaterial, rememberDevice) {
    runtimePinMaterial = String(pinMaterial || '');
    const s = loadSession();
    if (s) {
      if (rememberDevice) s.rememberedPinMaterial = runtimePinMaterial;
      else delete s.rememberedPinMaterial;
      saveSession(s);
    }
  }

  function clearAllAuthState() {
    runtimePinMaterial = '';
    runtimeOtp = null;
    storageRemove(LS_SESSION);
    storageRemove(LS_PENDING);
  }

  function getProviderLabel(provider) {
    return provider === 'microsoft' ? 'Microsoft' : 'Google';
  }

  function getStorageLabel(provider) {
    return provider === 'microsoft' ? 'OneDrive (AppRoot)' : 'Google Drive (appDataFolder)';
  }

  // ---------- Khởi tạo luồng OAuth (Google & Microsoft) ----------
  async function buildAuthUrl(provider, opts) {
    const cfg = getConfig();
    const p = String(provider || '').toLowerCase();
    const state = IDCrypto.generateRandomToken(24);
    const redirectUri = cfg.activeRedirectUri;
    const prompt = (opts && opts.prompt) || 'select_account';
    const loginHint = (opts && opts.loginHint) || '';

    if (p === 'google') {
      if (!cfg.googleClientId) {
        throw new Error('Chưa cấu hình Google Client ID. Hãy mở mục "Cấu hình Client ID" để dán Google Client ID.');
      }
      storageSet(LS_PENDING, JSON.stringify({
        provider: 'google',
        state: state,
        redirectUri: redirectUri,
        createdAt: Date.now(),
        reauth: Boolean(opts && opts.reauth)
      }));
      const params = new URLSearchParams({
        client_id: cfg.googleClientId,
        redirect_uri: redirectUri,
        response_type: 'token',
        scope: GOOGLE_SCOPES,
        state: state,
        include_granted_scopes: 'true',
        prompt: prompt
      });
      if (loginHint) params.set('login_hint', loginHint);
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString();
    }

    if (p === 'microsoft') {
      if (!cfg.microsoftClientId) {
        throw new Error('Chưa cấu hình Microsoft Client ID. Hãy mở mục "Cấu hình Client ID" để dán Microsoft Client ID.');
      }
      const codeVerifier = IDCrypto.generateRandomToken(48);
      const codeChallenge = await IDCrypto.sha256Base64Url(codeVerifier);
      storageSet(LS_PENDING, JSON.stringify({
        provider: 'microsoft',
        state: state,
        codeVerifier: codeVerifier,
        redirectUri: redirectUri,
        createdAt: Date.now(),
        reauth: Boolean(opts && opts.reauth)
      }));
      const params = new URLSearchParams({
        client_id: cfg.microsoftClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        response_mode: 'query',
        scope: MICROSOFT_SCOPES,
        state: state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: prompt
      });
      if (loginHint) params.set('login_hint', loginHint);
      return 'https://login.microsoftonline.com/common/oauth2/v2/authorize?' + params.toString();
    }

    throw new Error('Nhà cung cấp đăng nhập không hợp lệ: ' + provider);
  }

  async function startLogin(provider, opts) {
    const authUrl = await buildAuthUrl(provider, opts);
    if (isNativeCapacitor()) {
      const Browser = getCapacitorPlugin('Browser');
      if (Browser && Browser.open) {
        await Browser.open({ url: authUrl, presentationStyle: 'popover' });
        return { mode: 'native_browser', url: authUrl };
      }
    }
    if (typeof window !== 'undefined' && window.location) {
      window.location.href = authUrl;
      return { mode: 'web_redirect', url: authUrl };
    }
    return { mode: 'url_only', url: authUrl };
  }

  function parseOAuthParamsFromUrl(urlStr) {
    const raw = String(urlStr || '');
    if (!raw) return null;
    let queryStr = '';
    let hashStr = '';
    const hashIdx = raw.indexOf('#');
    const beforeHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    if (hashIdx >= 0) hashStr = raw.slice(hashIdx + 1);
    const qIdx = beforeHash.indexOf('?');
    if (qIdx >= 0) queryStr = beforeHash.slice(qIdx + 1);

    const qp = new URLSearchParams(queryStr);
    const hp = new URLSearchParams(hashStr);
    const code = qp.get('code') || hp.get('code') || '';
    const accessToken = hp.get('access_token') || qp.get('access_token') || '';
    const expiresIn = Number(hp.get('expires_in') || qp.get('expires_in') || 3600);
    const state = qp.get('state') || hp.get('state') || '';
    const error = qp.get('error') || hp.get('error') || '';
    const errorDesc = qp.get('error_description') || hp.get('error_description') || '';

    if (!code && !accessToken && !error) return null;
    return { code, accessToken, expiresIn, state, error, errorDesc };
  }

  async function exchangeMicrosoftCode(code, codeVerifier, redirectUri) {
    const cfg = getConfig();
    const body = new URLSearchParams({
      client_id: cfg.microsoftClientId,
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
      scope: MICROSOFT_SCOPES
    });
    const res = await getFetch()('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error('Không đổi được mã xác thực Microsoft: ' + (data.error_description || data.error || res.status));
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000
    };
  }

  async function refreshMicrosoftToken(session) {
    const s = session || loadSession();
    if (!s || s.provider !== 'microsoft' || !s.refreshToken) {
      const err = new Error('Phiên đăng nhập Microsoft đã hết hạn. Vui lòng đăng nhập lại.');
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    const cfg = getConfig();
    const body = new URLSearchParams({
      client_id: cfg.microsoftClientId,
      grant_type: 'refresh_token',
      refresh_token: s.refreshToken,
      scope: MICROSOFT_SCOPES
    });
    const res = await getFetch()('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      const err = new Error('Không gia hạn được phiên Microsoft: ' + (data.error_description || data.error || res.status));
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    s.accessToken = data.access_token;
    if (data.refresh_token) s.refreshToken = data.refresh_token;
    s.expiresAt = Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000;
    s.tokenExpired = false;
    saveSession(s);
    return s;
  }

  async function ensureFreshToken(session) {
    let s = session || loadSession();
    if (!s || !s.accessToken) {
      const err = new Error('Bạn chưa đăng nhập tài khoản đám mây.');
      err.code = 'NOT_SIGNED_IN';
      throw err;
    }
    const soonExpired = !s.expiresAt || (Date.now() + 90 * 1000 >= s.expiresAt);
    if (!soonExpired) return s;

    if (s.provider === 'microsoft' && s.refreshToken) {
      return refreshMicrosoftToken(s);
    }
    s.tokenExpired = true;
    saveSession(s);
    const err = new Error('Phiên đăng nhập ' + getProviderLabel(s.provider) + ' đã hết hạn. Bấm "Gia hạn đăng nhập" để tiếp tục sao lưu.');
    err.code = 'TOKEN_EXPIRED';
    throw err;
  }

  async function fetchUserProfile(provider, accessToken) {
    if (provider === 'google') {
      const res = await getFetch()('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: 'Bearer ' + accessToken }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.email) {
        throw new Error('Không lấy được email tài khoản Google (' + res.status + ').');
      }
      return {
        email: String(data.email).trim().toLowerCase(),
        name: String(data.name || data.email).trim()
      };
    }

    if (provider === 'microsoft') {
      const res = await getFetch()('https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName', {
        headers: { Authorization: 'Bearer ' + accessToken }
      });
      const data = await res.json().catch(() => ({}));
      const email = String(data.mail || data.userPrincipalName || '').trim().toLowerCase();
      if (!res.ok || !email) {
        throw new Error('Không lấy được email tài khoản Microsoft (' + res.status + ').');
      }
      return {
        email: email,
        name: String(data.displayName || email).trim()
      };
    }

    throw new Error('Nhà cung cấp không hợp lệ.');
  }

  async function handleOAuthCallbackUrl(urlStr) {
    const parsed = parseOAuthParamsFromUrl(urlStr);
    if (!parsed) return null;

    let pending = null;
    try {
      const raw = storageGet(LS_PENDING);
      if (raw) pending = JSON.parse(raw);
    } catch (e) {}
    storageRemove(LS_PENDING);

    if (parsed.error) {
      throw new Error('Đăng nhập bị từ chối hoặc lỗi: ' + (parsed.errorDesc || parsed.error));
    }
    if (!pending || !pending.provider || !pending.state) {
      throw new Error('Phiên xác thực đã hết hạn. Vui lòng bấm đăng nhập lại.');
    }
    if (parsed.state !== pending.state) {
      throw new Error('Mã bảo mật OAuth (state) không khớp. Vui lòng thử đăng nhập lại.');
    }

    let tokenData;
    if (pending.provider === 'google') {
      if (!parsed.accessToken) {
        throw new Error('Không nhận được mã truy cập từ Google.');
      }
      tokenData = {
        accessToken: parsed.accessToken,
        refreshToken: '',
        expiresAt: Date.now() + Math.max(60, parsed.expiresIn || 3600) * 1000
      };
    } else if (pending.provider === 'microsoft') {
      if (!parsed.code || !pending.codeVerifier) {
        throw new Error('Thiếu mã xác thực PKCE từ Microsoft.');
      }
      tokenData = await exchangeMicrosoftCode(parsed.code, pending.codeVerifier, pending.redirectUri);
    } else {
      throw new Error('Nhà cung cấp OAuth không được hỗ trợ.');
    }

    const profile = await fetchUserProfile(pending.provider, tokenData.accessToken);
    const prev = loadSession();
    const isSameVerifiedAccount = Boolean(
      pending.reauth &&
      prev &&
      prev.otpVerified &&
      prev.provider === pending.provider &&
      prev.email === profile.email
    );

    const session = {
      provider: pending.provider,
      email: profile.email,
      name: profile.name,
      accessToken: tokenData.accessToken,
      refreshToken: tokenData.refreshToken || (isSameVerifiedAccount ? (prev.refreshToken || '') : ''),
      expiresAt: tokenData.expiresAt,
      tokenExpired: false,
      otpVerified: isSameVerifiedAccount,
      accountSecret: isSameVerifiedAccount ? (prev.accountSecret || '') : '',
      pinSalt: isSameVerifiedAccount ? (prev.pinSalt || '') : '',
      rememberedPinMaterial: isSameVerifiedAccount ? (prev.rememberedPinMaterial || '') : '',
      lastBackupAt: isSameVerifiedAccount ? (prev.lastBackupAt || 0) : 0,
      lastDigest: isSameVerifiedAccount ? (prev.lastDigest || '') : '',
      pendingBackup: isSameVerifiedAccount ? Boolean(prev.pendingBackup) : false
    };

    if (!isSameVerifiedAccount) {
      runtimePinMaterial = '';
      runtimeOtp = null;
    }
    saveSession(session);
    return { session: session, reauthenticated: isSameVerifiedAccount };
  }

  // ---------- Gửi & Xác minh OTP 6 số qua Email tài khoản ----------
  function encodeUtf8Base64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return (typeof btoa === 'function') ? btoa(bin) : Buffer.from(bytes).toString('base64');
  }

  function buildOtpEmailContent(email, code) {
    const subject = 'Mã xác minh đăng nhập ID Scan: ' + code;
    const textBody = [
      'Xin chào,',
      '',
      'Mã xác minh đăng nhập ứng dụng ID Scan của bạn là: ' + code,
      '',
      'Mã này có hiệu lực trong 5 phút và chỉ dùng cho tài khoản ' + email + '.',
      'Nếu bạn không yêu cầu đăng nhập ID Scan, hãy bỏ qua email này và không chia sẻ mã cho bất kỳ ai.',
      '',
      '— ID Scan (Zero-Knowledge E2EE Backup)'
    ].join('\r\n');
    return { subject, textBody };
  }

  async function sendGoogleOtpEmail(accessToken, email, code) {
    const { subject, textBody } = buildOtpEmailContent(email, code);
    const mime = [
      'To: ' + email,
      'From: ID Scan <' + email + '>',
      'Subject: =?UTF-8?B?' + encodeUtf8Base64(subject) + '?=',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      encodeUtf8Base64(textBody)
    ].join('\r\n');
    const raw = IDCrypto.bytesToBase64Url(new TextEncoder().encode(mime));

    const res = await getFetch()('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ raw: raw })
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error('Không gửi được email OTP qua Gmail API (HTTP ' + res.status + '). Hãy kiểm tra đã bật Gmail API trong Google Cloud Console. ' + detail.slice(0, 140));
    }
  }

  async function sendMicrosoftOtpEmail(accessToken, email, code) {
    const { subject, textBody } = buildOtpEmailContent(email, code);
    const res = await getFetch()('https://graph.microsoft.com/v1.0/me/sendMail', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message: {
          subject: subject,
          body: { contentType: 'Text', content: textBody },
          toRecipients: [{ emailAddress: { address: email } }]
        },
        saveToSentItems: false
      })
    });
    if (!res.ok && res.status !== 202) {
      const detail = await res.text().catch(() => '');
      throw new Error('Không gửi được email OTP qua Microsoft Graph (HTTP ' + res.status + '). Hãy kiểm tra quyền Mail.Send trên Azure App. ' + detail.slice(0, 140));
    }
  }

  function getOtpCooldownRemainingMs() {
    if (!runtimeOtp || !runtimeOtp.sentAt) return 0;
    return Math.max(0, OTP_RESEND_COOLDOWN_MS - (Date.now() - runtimeOtp.sentAt));
  }

  async function sendEmailOtp(opts) {
    const s = await ensureFreshToken();
    const force = Boolean(opts && opts.force);
    const remain = getOtpCooldownRemainingMs();
    if (!force && remain > 0) {
      throw new Error('Vui lòng đợi ' + Math.ceil(remain / 1000) + ' giây trước khi gửi lại mã OTP.');
    }

    const code = IDCrypto.generateOtp6();
    const nonce = IDCrypto.generateRandomToken(16);
    const hash = await IDCrypto.hashOtp(code, nonce);

    if (s.provider === 'google') {
      await sendGoogleOtpEmail(s.accessToken, s.email, code);
    } else if (s.provider === 'microsoft') {
      await sendMicrosoftOtpEmail(s.accessToken, s.email, code);
    } else {
      throw new Error('Nhà cung cấp không hợp lệ.');
    }

    runtimeOtp = {
      hash: hash,
      nonce: nonce,
      email: s.email,
      sentAt: Date.now(),
      expiresAt: Date.now() + OTP_TTL_MS,
      attempts: 0
    };
    return { email: s.email, expiresAt: runtimeOtp.expiresAt };
  }

  async function verifyEmailOtp(inputCode) {
    const s = loadSession();
    if (!s) throw new Error('Chưa có phiên đăng nhập.');
    if (!runtimeOtp || runtimeOtp.email !== s.email) {
      throw new Error('Mã xác minh chưa được gửi hoặc đã mất. Hãy bấm "Gửi lại mã".');
    }
    if (Date.now() > runtimeOtp.expiresAt) {
      runtimeOtp = null;
      throw new Error('Mã xác minh đã hết hạn (quá 5 phút). Hãy bấm "Gửi lại mã".');
    }
    const clean = String(inputCode || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) {
      throw new Error('Vui lòng nhập đủ 6 chữ số của mã xác minh.');
    }

    const candidateHash = await IDCrypto.hashOtp(clean, runtimeOtp.nonce);
    if (candidateHash !== runtimeOtp.hash) {
      runtimeOtp.attempts++;
      const left = OTP_MAX_ATTEMPTS - runtimeOtp.attempts;
      if (left <= 0) {
        runtimeOtp = null;
        throw new Error('Bạn đã nhập sai quá 5 lần. Hãy bấm "Gửi lại mã" để nhận mã mới.');
      }
      throw new Error('Mã xác minh chưa đúng (còn ' + left + ' lần thử).');
    }

    runtimeOtp = null;
    s.otpVerified = true;
    saveSession(s);
    return s;
  }

  // ---------- Thao tác tệp riêng tư trên Google Drive appDataFolder & OneDrive AppRoot ----------
  async function findGoogleAppDataFile(accessToken, filename) {
    const q = encodeURIComponent("name='" + filename + "' and trashed=false");
    const url = 'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name,modifiedTime,size)&q=' + q;
    const res = await getFetch()(url, {
      headers: { Authorization: 'Bearer ' + accessToken }
    });
    if (res.status === 401) {
      const err = new Error('Phiên Google đã hết hạn.');
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    if (!res.ok) {
      throw new Error('Lỗi truy vấn Google Drive appDataFolder (HTTP ' + res.status + ').');
    }
    const data = await res.json().catch(() => ({}));
    return (Array.isArray(data.files) && data.files.length) ? data.files[0] : null;
  }

  async function readGoogleAppDataJson(accessToken, filename) {
    const file = await findGoogleAppDataFile(accessToken, filename);
    if (!file || !file.id) return null;
    const res = await getFetch()('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(file.id) + '?alt=media', {
      headers: { Authorization: 'Bearer ' + accessToken }
    });
    if (res.status === 404) return null;
    if (res.status === 401) {
      const err = new Error('Phiên Google đã hết hạn.');
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    if (!res.ok) {
      throw new Error('Không đọc được ' + filename + ' trên Google Drive (HTTP ' + res.status + ').');
    }
    return res.json();
  }

  async function writeGoogleAppDataJson(accessToken, filename, obj) {
    const jsonText = JSON.stringify(obj);
    const existing = await findGoogleAppDataFile(accessToken, filename);
    if (existing && existing.id) {
      const res = await getFetch()(
        'https://www.googleapis.com/upload/drive/v3/files/' + encodeURIComponent(existing.id) + '?uploadType=media',
        {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer ' + accessToken,
            'Content-Type': 'application/json; charset=UTF-8'
          },
          body: jsonText
        }
      );
      if (res.status === 401) {
        const err = new Error('Phiên Google đã hết hạn.');
        err.code = 'TOKEN_EXPIRED';
        throw err;
      }
      if (!res.ok) {
        throw new Error('Không cập nhật được ' + filename + ' trên Google Drive (HTTP ' + res.status + ').');
      }
      return res.json().catch(() => ({ id: existing.id }));
    }

    const boundary = 'idscan_boundary_' + Date.now();
    const metadata = JSON.stringify({ name: filename, parents: ['appDataFolder'] });
    const multipartBody = [
      '--' + boundary,
      'Content-Type: application/json; charset=UTF-8',
      '',
      metadata,
      '--' + boundary,
      'Content-Type: application/json; charset=UTF-8',
      '',
      jsonText,
      '--' + boundary + '--'
    ].join('\r\n');

    const res = await getFetch()(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          'Content-Type': 'multipart/related; boundary=' + boundary
        },
        body: multipartBody
      }
    );
    if (res.status === 401) {
      const err = new Error('Phiên Google đã hết hạn.');
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    if (!res.ok) {
      throw new Error('Không tạo được ' + filename + ' trên Google Drive (HTTP ' + res.status + ').');
    }
    return res.json().catch(() => ({}));
  }

  async function readOneDriveAppRootJson(accessToken, filename) {
    const url = 'https://graph.microsoft.com/v1.0/me/drive/special/approot:/' + encodeURIComponent(filename) + ':/content';
    const res = await getFetch()(url, {
      headers: { Authorization: 'Bearer ' + accessToken }
    });
    if (res.status === 404) return null;
    if (res.status === 401) {
      const err = new Error('Phiên Microsoft đã hết hạn.');
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    if (!res.ok) {
      throw new Error('Không đọc được ' + filename + ' trên OneDrive AppRoot (HTTP ' + res.status + ').');
    }
    return res.json();
  }

  async function writeOneDriveAppRootJson(accessToken, filename, obj) {
    const url = 'https://graph.microsoft.com/v1.0/me/drive/special/approot:/' + encodeURIComponent(filename) + ':/content';
    const res = await getFetch()(url, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json; charset=UTF-8'
      },
      body: JSON.stringify(obj)
    });
    if (res.status === 401) {
      const err = new Error('Phiên Microsoft đã hết hạn.');
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }
    if (!res.ok) {
      throw new Error('Không ghi được ' + filename + ' lên OneDrive AppRoot (HTTP ' + res.status + ').');
    }
    return res.json().catch(() => ({}));
  }

  async function readCloudJson(filename) {
    let s = await ensureFreshToken();
    try {
      if (s.provider === 'google') return await readGoogleAppDataJson(s.accessToken, filename);
      if (s.provider === 'microsoft') return await readOneDriveAppRootJson(s.accessToken, filename);
    } catch (e) {
      if (e && e.code === 'TOKEN_EXPIRED' && s.provider === 'microsoft' && s.refreshToken) {
        s = await refreshMicrosoftToken(s);
        return readOneDriveAppRootJson(s.accessToken, filename);
      }
      if (e && e.code === 'TOKEN_EXPIRED') {
        s.tokenExpired = true;
        saveSession(s);
      }
      throw e;
    }
    throw new Error('Nhà cung cấp không hợp lệ.');
  }

  async function writeCloudJson(filename, obj) {
    let s = await ensureFreshToken();
    try {
      if (s.provider === 'google') return await writeGoogleAppDataJson(s.accessToken, filename, obj);
      if (s.provider === 'microsoft') return await writeOneDriveAppRootJson(s.accessToken, filename, obj);
    } catch (e) {
      if (e && e.code === 'TOKEN_EXPIRED' && s.provider === 'microsoft' && s.refreshToken) {
        s = await refreshMicrosoftToken(s);
        return writeOneDriveAppRootJson(s.accessToken, filename, obj);
      }
      if (e && e.code === 'TOKEN_EXPIRED') {
        s.tokenExpired = true;
        saveSession(s);
      }
      throw e;
    }
    throw new Error('Nhà cung cấp không hợp lệ.');
  }

  // ---------- Kiểm tra trạng thái đám mây, thiết lập / mở khóa Mã PIN, Sao lưu & Khôi phục ----------
  async function inspectCloudState() {
    const s = await ensureFreshToken();
    if (!s.otpVerified) throw new Error('Cần xác minh mã OTP gửi qua email trước.');

    const keyDoc = await readCloudJson(KEY_FILENAME);
    const backupEnv = await readCloudJson(BACKUP_FILENAME);

    if (keyDoc && keyDoc.accountSecret && keyDoc.pinSalt) {
      s.accountSecret = keyDoc.accountSecret;
      s.pinSalt = keyDoc.pinSalt;
      saveSession(s);
    }

    return {
      hasKey: Boolean(keyDoc && keyDoc.accountSecret && keyDoc.pinSalt),
      hasBackup: Boolean(backupEnv && backupEnv.ct),
      backupMeta: backupEnv ? {
        count: Number(backupEnv.count) || 0,
        updatedAt: backupEnv.updatedAt || '',
        email: backupEnv.email || s.email
      } : null,
      keyDoc: keyDoc,
      backupEnvelope: backupEnv
    };
  }

  async function setupNewPin(pin, rememberDevice) {
    const s = await ensureFreshToken();
    if (!s.otpVerified) throw new Error('Cần xác minh mã OTP trước khi đặt Mã PIN.');

    const accountSecret = IDCrypto.generateAccountSecret();
    const pinSalt = IDCrypto.generatePinSalt();
    const pinMaterial = await IDCrypto.derivePinMaterial(pin, pinSalt);
    const nowIso = new Date().toISOString();

    await writeCloudJson(KEY_FILENAME, {
      v: 1,
      app: 'ID Scan',
      provider: s.provider,
      email: s.email,
      accountSecret: accountSecret,
      pinSalt: pinSalt,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    s.accountSecret = accountSecret;
    s.pinSalt = pinSalt;
    saveSession(s);
    setActivePinMaterial(pinMaterial, Boolean(rememberDevice));
    return { session: loadSession(), accountSecret, pinSalt };
  }

  async function unlockWithPin(pin, rememberDevice) {
    const s = await ensureFreshToken();
    if (!s.otpVerified) throw new Error('Cần xác minh mã OTP trước khi nhập Mã PIN.');

    const keyDoc = await readCloudJson(KEY_FILENAME);
    if (!keyDoc || !keyDoc.accountSecret || !keyDoc.pinSalt) {
      throw new Error('Không tìm thấy khóa tài khoản trên đám mây. Hãy thiết lập Mã PIN mới.');
    }

    const pinMaterial = await IDCrypto.derivePinMaterial(pin, keyDoc.pinSalt);
    const envelope = await readCloudJson(BACKUP_FILENAME);
    let decrypted = null;

    if (envelope && envelope.ct) {
      decrypted = await IDCrypto.decryptBackupWithMaterial({
        envelope: envelope,
        pinMaterial: pinMaterial,
        accountSecret: keyDoc.accountSecret,
        provider: s.provider,
        email: s.email
      });
    }

    s.accountSecret = keyDoc.accountSecret;
    s.pinSalt = keyDoc.pinSalt;
    if (decrypted && envelope) {
      s.lastBackupAt = Date.parse(envelope.updatedAt || '') || Date.now();
      s.lastDigest = envelope.digest || '';
    }
    saveSession(s);
    setActivePinMaterial(pinMaterial, Boolean(rememberDevice));
    return {
      session: loadSession(),
      restoredRecords: decrypted ? decrypted.records : null,
      backupMeta: envelope ? { count: envelope.count, updatedAt: envelope.updatedAt } : null
    };
  }

  async function uploadEncryptedBackup(records, opts) {
    const force = Boolean(opts && opts.force);
    const s = await ensureFreshToken();
    if (!s.otpVerified) {
      const err = new Error('Chưa xác minh mã OTP email.');
      err.code = 'OTP_REQUIRED';
      throw err;
    }

    const pinMaterial = getActivePinMaterial(s);
    if (!pinMaterial) {
      s.pendingBackup = true;
      saveSession(s);
      const err = new Error('Cần nhập Mã PIN khôi phục để mã hóa và sao lưu.');
      err.code = 'PIN_LOCKED';
      throw err;
    }

    if (!s.accountSecret || !s.pinSalt) {
      const keyDoc = await readCloudJson(KEY_FILENAME);
      if (!keyDoc || !keyDoc.accountSecret || !keyDoc.pinSalt) {
        const err = new Error('Chưa thiết lập khóa tài khoản sao lưu.');
        err.code = 'KEY_MISSING';
        throw err;
      }
      s.accountSecret = keyDoc.accountSecret;
      s.pinSalt = keyDoc.pinSalt;
      saveSession(s);
    }

    const digest = await IDCrypto.computeRecordsDigest(records);
    if (!force && s.lastDigest && s.lastDigest === digest && !s.pendingBackup) {
      return { skipped: true, digest: digest, updatedAt: s.lastBackupAt };
    }

    const envelope = await IDCrypto.encryptBackupWithMaterial({
      records: records,
      pinMaterial: pinMaterial,
      accountSecret: s.accountSecret,
      provider: s.provider,
      email: s.email
    });

    await writeCloudJson(BACKUP_FILENAME, envelope);
    s.lastBackupAt = Date.parse(envelope.updatedAt) || Date.now();
    s.lastDigest = envelope.digest;
    s.pendingBackup = false;
    s.tokenExpired = false;
    saveSession(s);
    return { skipped: false, digest: envelope.digest, count: envelope.count, updatedAt: s.lastBackupAt };
  }

  async function downloadAndDecryptBackup(explicitPin) {
    const s = await ensureFreshToken();
    if (!s.otpVerified) throw new Error('Chưa xác minh mã OTP email.');

    const keyDoc = await readCloudJson(KEY_FILENAME);
    if (!keyDoc || !keyDoc.accountSecret || !keyDoc.pinSalt) {
      throw new Error('Không tìm thấy tệp khóa trên đám mây.');
    }
    const envelope = await readCloudJson(BACKUP_FILENAME);
    if (!envelope || !envelope.ct) {
      return { found: false, records: [] };
    }

    const pinMaterial = explicitPin
      ? await IDCrypto.derivePinMaterial(explicitPin, keyDoc.pinSalt)
      : getActivePinMaterial(s);
    if (!pinMaterial) {
      const err = new Error('Cần nhập Mã PIN khôi phục để giải mã bản sao lưu.');
      err.code = 'PIN_LOCKED';
      throw err;
    }

    const payload = await IDCrypto.decryptBackupWithMaterial({
      envelope: envelope,
      pinMaterial: pinMaterial,
      accountSecret: keyDoc.accountSecret,
      provider: s.provider,
      email: s.email
    });

    s.accountSecret = keyDoc.accountSecret;
    s.pinSalt = keyDoc.pinSalt;
    s.lastBackupAt = Date.parse(envelope.updatedAt) || s.lastBackupAt || Date.now();
    saveSession(s);
    return {
      found: true,
      records: payload.records,
      count: payload.records.length,
      updatedAt: envelope.updatedAt || ''
    };
  }

  async function changePinAndReencrypt(newPin, records, rememberDevice) {
    const s = await ensureFreshToken();
    if (!s.otpVerified) throw new Error('Chưa xác minh mã OTP email.');

    const keyDoc = await readCloudJson(KEY_FILENAME);
    const accountSecret = (keyDoc && keyDoc.accountSecret) || s.accountSecret || IDCrypto.generateAccountSecret();
    const newPinSalt = IDCrypto.generatePinSalt();
    const newPinMaterial = await IDCrypto.derivePinMaterial(newPin, newPinSalt);
    const nowIso = new Date().toISOString();

    await writeCloudJson(KEY_FILENAME, {
      v: 1,
      app: 'ID Scan',
      provider: s.provider,
      email: s.email,
      accountSecret: accountSecret,
      pinSalt: newPinSalt,
      createdAt: (keyDoc && keyDoc.createdAt) || nowIso,
      updatedAt: nowIso
    });

    s.accountSecret = accountSecret;
    s.pinSalt = newPinSalt;
    saveSession(s);
    setActivePinMaterial(newPinMaterial, Boolean(rememberDevice));

    return uploadEncryptedBackup(records, { force: true });
  }

  function markPendingBackup() {
    const s = loadSession();
    if (!s) return;
    s.pendingBackup = true;
    saveSession(s);
  }

  return {
    KEY_FILENAME,
    BACKUP_FILENAME,
    GOOGLE_SCOPES,
    MICROSOFT_SCOPES,
    setFetchImpl,
    isNativeCapacitor,
    getConfig,
    saveConfig,
    loadSession,
    saveSession,
    hasActivePinMaterial,
    setActivePinMaterial,
    clearAllAuthState,
    getProviderLabel,
    getStorageLabel,
    buildAuthUrl,
    startLogin,
    parseOAuthParamsFromUrl,
    handleOAuthCallbackUrl,
    refreshMicrosoftToken,
    ensureFreshToken,
    getOtpCooldownRemainingMs,
    sendEmailOtp,
    verifyEmailOtp,
    inspectCloudState,
    setupNewPin,
    unlockWithPin,
    uploadEncryptedBackup,
    downloadAndDecryptBackup,
    changePinAndReencrypt,
    markPendingBackup
  };
});
