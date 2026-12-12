// ID Scan — Mô-đun mã hóa đầu cuối Zero-Knowledge (Split-Key AES-256-GCM)
// Khóa giải mã chỉ tồn tại tạm thời trên thiết bị, được dẫn xuất từ:
//   1) Mã PIN riêng của người dùng (PBKDF2-SHA256 210.000 vòng, không bao giờ gửi lên máy chủ)
//   2) Khóa bí mật tài khoản 256-bit lưu riêng trong Google Drive appDataFolder / OneDrive AppRoot
//   3) Ngữ cảnh xác thực AAD gắn chặt (nhà cung cấp + email tài khoản)
// => Kể cả khi lộ file mã hóa + Mã PIN cho tài khoản khác, HOẶC khi nhà cung cấp đám mây bị xâm nhập,
//    đều KHÔNG thể giải mã được dữ liệu CCCD.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IDCrypto = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT_VERSION = 1;
  const PBKDF2_ITERATIONS = 210000;
  const ALG_NAME = 'AES-256-GCM';
  const KDF_NAME = 'PBKDF2-SHA256-210000+HKDF-SHA256';
  const te = new TextEncoder();
  const td = new TextDecoder();

  function getCrypto() {
    const c = (typeof globalThis !== 'undefined' && globalThis.crypto) ||
      (typeof window !== 'undefined' && window.crypto) ||
      (typeof self !== 'undefined' && self.crypto);
    if (!c || !c.subtle || !c.getRandomValues) {
      throw new Error('Trình duyệt hoặc môi trường hiện tại không hỗ trợ Web Crypto API (HTTPS/Secure Context).');
    }
    return c;
  }

  function randomBytes(len) {
    const out = new Uint8Array(len);
    getCrypto().getRandomValues(out);
    return out;
  }

  function bytesToBase64Url(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    const b64 = (typeof btoa === 'function')
      ? btoa(bin)
      : Buffer.from(u8).toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToBytes(str) {
    const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean.length % 4 ? '='.repeat(4 - (clean.length % 4)) : '';
    const b64 = clean + pad;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  function bytesToHex(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let out = '';
    for (let i = 0; i < u8.length; i++) {
      out += u8[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  function concatBytes(a, b) {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function normalizeIdentity(provider, email) {
    const p = String(provider || '').trim().toLowerCase();
    const e = String(email || '').trim().toLowerCase();
    if (!p || !e) throw new Error('Thiếu thông tin tài khoản xác thực (provider/email).');
    return { provider: p, email: e };
  }

  function buildAadString(provider, email) {
    const id = normalizeIdentity(provider, email);
    return 'IDScan-E2EE-v' + FORMAT_VERSION + '|' + id.provider + '|' + id.email;
  }

  function generateAccountSecret() {
    return bytesToBase64Url(randomBytes(32)); // 256-bit secret lưu trên appDataFolder/AppRoot
  }

  function generatePinSalt() {
    return bytesToBase64Url(randomBytes(16)); // 128-bit salt cho PBKDF2
  }

  function generateRandomToken(byteLen) {
    return bytesToBase64Url(randomBytes(byteLen || 32));
  }

  // Sinh mã OTP 6 chữ số ngẫu nhiên an toàn bằng rejection sampling (không lệch phân phối)
  function generateOtp6() {
    const c = getCrypto();
    const buf = new Uint32Array(1);
    const limit = 4294000000; // bội của 1_000_000 nhỏ hơn 2^32
    let v = 0;
    do {
      c.getRandomValues(buf);
      v = buf[0];
    } while (v >= limit);
    return String(v % 1000000).padStart(6, '0');
  }

  async function sha256Bytes(data) {
    const subtle = getCrypto().subtle;
    const u8 = typeof data === 'string' ? te.encode(data) : (data instanceof Uint8Array ? data : new Uint8Array(data));
    const buf = await subtle.digest('SHA-256', u8);
    return new Uint8Array(buf);
  }

  async function sha256Hex(data) {
    return bytesToHex(await sha256Bytes(data));
  }

  async function sha256Base64Url(data) {
    return bytesToBase64Url(await sha256Bytes(data));
  }

  async function hashOtp(otp, nonce) {
    const code = String(otp || '').trim();
    const n = String(nonce || '');
    return sha256Hex('IDScan-OTP-v1|' + n + '|' + code);
  }

  // Chuẩn hóa danh sách bản ghi để tính dấu vân tay SHA-256 ổn định (phát hiện thay đổi chính xác)
  function canonicalizeRecords(records) {
    const list = Array.isArray(records) ? records : [];
    const normalized = list.map(r => ({
      id: String(r && r.id || ''),
      ts: Number(r && r.ts) || 0,
      dateKey: String(r && r.dateKey || ''),
      source: String(r && r.source || 'qr'),
      f: Array.isArray(r && r.f) ? r.f.map(x => String(x == null ? '' : x)) : [],
      phone: String(r && r.phone || ''),
      marital: String(r && r.marital || ''),
      contractor: String(r && r.contractor || ''),
      note: String(r && r.note || '')
    }));
    normalized.sort((a, b) => (a.ts - b.ts) || a.id.localeCompare(b.id));
    return normalized;
  }

  async function computeRecordsDigest(records) {
    const canon = canonicalizeRecords(records);
    return sha256Hex(JSON.stringify(canon));
  }

  // Bước 1: Dẫn xuất vật liệu khóa từ Mã PIN người dùng (PBKDF2-SHA256 210.000 vòng)
  async function derivePinMaterial(pin, pinSaltB64) {
    const p = String(pin == null ? '' : pin);
    if (p.length < 6) {
      throw new Error('Mã PIN khôi phục cần tối thiểu 6 ký tự.');
    }
    const saltBytes = base64UrlToBytes(pinSaltB64);
    if (saltBytes.length < 16) {
      throw new Error('Salt của Mã PIN không hợp lệ.');
    }
    const subtle = getCrypto().subtle;
    const baseKey = await subtle.importKey(
      'raw',
      te.encode(p),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const bits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS
      },
      baseKey,
      256
    );
    return bytesToBase64Url(new Uint8Array(bits));
  }

  // Bước 2: Kết hợp Split-Key (pinMaterial + accountSecret) bằng HKDF-SHA256 gắn chặt ngữ cảnh tài khoản (AAD)
  async function deriveFileAesKey(pinMaterialB64, accountSecretB64, fileSaltBytes, aadStr, usages) {
    const pinBytes = base64UrlToBytes(pinMaterialB64);
    const secretBytes = base64UrlToBytes(accountSecretB64);
    if (pinBytes.length !== 32) throw new Error('Vật liệu khóa PIN không hợp lệ.');
    if (secretBytes.length !== 32) throw new Error('Khóa bí mật tài khoản đám mây không hợp lệ.');

    const ikm = concatBytes(pinBytes, secretBytes);
    const subtle = getCrypto().subtle;
    const hkdfKey = await subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveKey']);
    return subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: fileSaltBytes,
        info: te.encode(aadStr)
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  }

  async function encryptBackupWithMaterial(opts) {
    const { records, pinMaterial, accountSecret, provider, email } = opts || {};
    const id = normalizeIdentity(provider, email);
    const aadStr = buildAadString(id.provider, id.email);
    const fileSaltBytes = randomBytes(16);
    const ivBytes = randomBytes(12);

    const canon = canonicalizeRecords(records);
    const digest = await sha256Hex(JSON.stringify(canon));
    const nowIso = new Date().toISOString();
    const payload = {
      v: FORMAT_VERSION,
      app: 'ID Scan',
      provider: id.provider,
      email: id.email,
      updatedAt: nowIso,
      count: canon.length,
      digest: digest,
      records: canon
    };

    const aesKey = await deriveFileAesKey(pinMaterial, accountSecret, fileSaltBytes, aadStr, ['encrypt']);
    const subtle = getCrypto().subtle;
    const ctBuf = await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes,
        additionalData: te.encode(aadStr),
        tagLength: 128
      },
      aesKey,
      te.encode(JSON.stringify(payload))
    );

    return {
      v: FORMAT_VERSION,
      app: 'ID Scan',
      alg: ALG_NAME,
      kdf: KDF_NAME,
      provider: id.provider,
      email: id.email,
      fileSalt: bytesToBase64Url(fileSaltBytes),
      iv: bytesToBase64Url(ivBytes),
      ct: bytesToBase64Url(new Uint8Array(ctBuf)),
      count: canon.length,
      digest: digest,
      updatedAt: nowIso
    };
  }

  async function decryptBackupWithMaterial(opts) {
    const { envelope, pinMaterial, accountSecret, provider, email } = opts || {};
    if (!envelope || typeof envelope !== 'object' || !envelope.ct || !envelope.iv || !envelope.fileSalt) {
      throw new Error('Dữ liệu bản sao lưu bị hỏng hoặc không đúng định dạng ID Scan.');
    }
    const id = normalizeIdentity(provider, email);
    if (envelope.provider && String(envelope.provider).toLowerCase() !== id.provider) {
      throw new Error('Bản sao lưu này không thuộc nhà cung cấp tài khoản hiện tại.');
    }
    if (envelope.email && String(envelope.email).toLowerCase() !== id.email) {
      throw new Error('Bản sao lưu này thuộc tài khoản khác — không thể giải mã bằng tài khoản hiện tại.');
    }

    const aadStr = buildAadString(id.provider, id.email);
    const fileSaltBytes = base64UrlToBytes(envelope.fileSalt);
    const ivBytes = base64UrlToBytes(envelope.iv);
    const ctBytes = base64UrlToBytes(envelope.ct);

    const aesKey = await deriveFileAesKey(pinMaterial, accountSecret, fileSaltBytes, aadStr, ['decrypt']);
    const subtle = getCrypto().subtle;
    let plainBuf;
    try {
      plainBuf = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: ivBytes,
          additionalData: te.encode(aadStr),
          tagLength: 128
        },
        aesKey,
        ctBytes
      );
    } catch (e) {
      throw new Error('Không thể giải mã: Mã PIN không đúng hoặc khóa tài khoản không khớp.');
    }

    let payload;
    try {
      payload = JSON.parse(td.decode(plainBuf));
    } catch (e) {
      throw new Error('Nội dung giải mã không hợp lệ.');
    }
    if (!payload || !Array.isArray(payload.records)) {
      throw new Error('Bản sao lưu không chứa danh sách bản ghi hợp lệ.');
    }
    return payload;
  }

  // Hàm tiện lợi mã hóa / giải mã trực tiếp từ Mã PIN gốc + pinSalt + accountSecret
  async function encryptBackup(opts) {
    const { records, pin, pinSalt, accountSecret, provider, email } = opts || {};
    const pinMaterial = await derivePinMaterial(pin, pinSalt);
    return encryptBackupWithMaterial({ records, pinMaterial, accountSecret, provider, email });
  }

  async function decryptBackup(opts) {
    const { envelope, pin, pinSalt, accountSecret, provider, email } = opts || {};
    const pinMaterial = await derivePinMaterial(pin, pinSalt);
    return decryptBackupWithMaterial({ envelope, pinMaterial, accountSecret, provider, email });
  }

  return {
    FORMAT_VERSION,
    PBKDF2_ITERATIONS,
    ALG_NAME,
    KDF_NAME,
    bytesToBase64Url,
    base64UrlToBytes,
    generateAccountSecret,
    generatePinSalt,
    generateRandomToken,
    generateOtp6,
    sha256Hex,
    sha256Base64Url,
    hashOtp,
    computeRecordsDigest,
    derivePinMaterial,
    encryptBackupWithMaterial,
    decryptBackupWithMaterial,
    encryptBackup,
    decryptBackup
  };
});
