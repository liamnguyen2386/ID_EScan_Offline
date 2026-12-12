// ID EScan — Bộ xuất & nhập file Excel (.xlsx) thuần JavaScript, hoạt động hoàn toàn ngoại tuyến.
// - Xuất chuẩn OpenXML (.xlsx) ECMA-376, tự tách từng tháng thành từng sheet MM.YYYY (mới nhất bên trái -> cũ dần bên phải).
// - Nhập đọc được cả file .xlsx chưa nén (STORE) và file đã lưu lại bằng Microsoft Excel/LibreOffice (DEFLATE + sharedStrings).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IDExcel = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HEADERS = [
    'STT',
    'Số Căn cước',
    'Họ và tên',
    'Ngày sinh',
    'Giới tính',
    'Địa chỉ thường trú',
    'Ngày cấp',
    'Số điện thoại',
    'Tình trạng hôn nhân',
    'Số CMND',
    'Nhà thầu',
    'Ghi chú',
    'Thời gian quét'
  ];

  const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];
  const MIN_WIDTHS  = [ 7,  16,  24,  14,  11,  42,  14,  16,  20,  15,  22,  28,  21];
  const MAX_WIDTHS  = [10,  20,  36,  16,  13,  62,  16,  20,  22,  18,  38,  52,  24];

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDateVN(s) {
    const raw = String(s == null ? '' : s).trim();
    if (!raw) return '';
    const m = raw.match(/^(\d{2})(\d{2})(\d{4})$/) ||
              raw.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (!m) return raw;
    return pad2(+m[1]) + '/' + pad2(+m[2]) + '/' + m[3];
  }

  function formatDateTimeVN(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear() +
           ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function localDateKeyFromTs(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function monthKeyOf(rec) {
    const dk = rec && typeof rec.dateKey === 'string' ? rec.dateKey.trim() : '';
    if (/^\d{4}-\d{2}/.test(dk)) return dk.slice(0, 7);
    const ts = rec && Number(rec.ts);
    const fromTs = localDateKeyFromTs(ts || Date.now());
    return fromTs ? fromTs.slice(0, 7) : '0000-00';
  }

  function formatMonthSheetName(monthKey) {
    const m = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return String(monthKey || 'Sheet1').replace(/[\[\]\*:\?\/\\]/g, '.').slice(0, 31) || 'Sheet1';
    return m[2] + '.' + m[1]; // MM.YYYY
  }

  function groupRecordsByMonthDesc(records) {
    const map = new Map();
    const list = Array.isArray(records) ? records : [];
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (!rec) continue;
      const mk = monthKeyOf(rec);
      if (!map.has(mk)) map.set(mk, []);
      map.get(mk).push(rec);
    }
    // Thứ tự tháng mới nhất bên trái -> cũ dần về bên phải
    const keys = Array.from(map.keys()).sort((a, b) => b.localeCompare(a));
    return keys.map(mk => {
      const recs = map.get(mk).slice().sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
      return {
        monthKey: mk,
        sheetName: formatMonthSheetName(mk),
        records: recs
      };
    });
  }

  function xmlEsc(s) {
    return String(s == null ? '' : s)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function xmlUnesc(s) {
    return String(s == null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&amp;/g, '&');
  }

  function textCell(ref, value, styleIdx) {
    const str = String(value == null ? '' : value);
    if (!str) return '<c r="' + ref + '" s="' + styleIdx + '"/>';
    const escaped = xmlEsc(str);
    const needsSpace = /^\s|\s$|\s{2,}|\n/.test(str);
    return '<c r="' + ref + '" t="inlineStr" s="' + styleIdx + '"><is><t' +
           (needsSpace ? ' xml:space="preserve"' : '') + '>' + escaped + '</t></is></c>';
  }

  function numCell(ref, num, styleIdx) {
    return '<c r="' + ref + '" t="n" s="' + styleIdx + '"><v>' + Number(num) + '</v></c>';
  }

  function buildStylesXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2">' +
        '<font><sz val="11"/><color rgb="FF14202E"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="3">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0065CA"/><bgColor indexed="64"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="2">' +
        '<border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border>' +
          '<left style="thin"><color rgb="FFD3DCE6"/></left>' +
          '<right style="thin"><color rgb="FFD3DCE6"/></right>' +
          '<top style="thin"><color rgb="FFD3DCE6"/></top>' +
          '<bottom style="thin"><color rgb="FFD3DCE6"/></bottom>' +
          '<diagonal/>' +
        '</border>' +
      '</borders>' +
      '<cellStyleXfs count="1">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
      '</cellStyleXfs>' +
      '<cellXfs count="6">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="center" vertical="center" wrapText="1"/>' +
        '</xf>' +
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="left" vertical="center"/>' +
        '</xf>' +
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="center" vertical="center"/>' +
        '</xf>' +
        '<xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="center" vertical="center"/>' +
        '</xf>' +
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="left" vertical="center" wrapText="1"/>' +
        '</xf>' +
      '</cellXfs>' +
      '<cellStyles count="1">' +
        '<cellStyle name="Normal" xfId="0" builtinId="0"/>' +
      '</cellStyles>' +
      '</styleSheet>';
  }

  function buildSheetXml(records) {
    const widths = MIN_WIDTHS.slice();
    const rowsXml = [];

    let headerCells = '';
    for (let c = 0; c < HEADERS.length; c++) {
      headerCells += textCell(COL_LETTERS[c] + '1', HEADERS[c], 1);
    }
    rowsXml.push('<row r="1" ht="26" customHeight="1">' + headerCells + '</row>');

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const f = Array.isArray(rec.f) ? rec.f : [];
      const rowNum = i + 2;
      const vals = [
        i + 1,                                 // A: STT (đánh từ 1 trong mỗi sheet tháng)
        String(f[0] || '').trim(),             // B: Số Căn cước
        String(f[2] || '').trim(),             // C: Họ và tên
        formatDateVN(f[3]),                    // D: Ngày sinh
        String(f[4] || '').trim(),             // E: Giới tính
        String(f[5] || '').trim(),             // F: Địa chỉ thường trú
        formatDateVN(f[6]),                    // G: Ngày cấp
        String(rec.phone || '').trim(),        // H: Số điện thoại (giữ số 0 ở đầu)
        String(rec.marital || '').trim(),      // I: Tình trạng hôn nhân
        String(f[1] || '').trim(),             // J: Số CMND
        String(rec.contractor || '').trim(),   // K: Nhà thầu
        String(rec.note || '').trim(),         // L: Ghi chú
        formatDateTimeVN(rec.ts)               // M: Thời gian quét
      ];

      for (let c = 0; c < vals.length; c++) {
        const len = String(vals[c]).length + 3;
        if (len > widths[c]) widths[c] = Math.min(MAX_WIDTHS[c], len);
      }

      const cells =
        numCell('A' + rowNum, vals[0], 4) +
        textCell('B' + rowNum, vals[1], 2) +
        textCell('C' + rowNum, vals[2], 2) +
        textCell('D' + rowNum, vals[3], 3) +
        textCell('E' + rowNum, vals[4], 3) +
        textCell('F' + rowNum, vals[5], 5) +
        textCell('G' + rowNum, vals[6], 3) +
        textCell('H' + rowNum, vals[7], 2) +
        textCell('I' + rowNum, vals[8], 3) +
        textCell('J' + rowNum, vals[9], 2) +
        textCell('K' + rowNum, vals[10], 2) +
        textCell('L' + rowNum, vals[11], 5) +
        textCell('M' + rowNum, vals[12], 3);

      rowsXml.push('<row r="' + rowNum + '" ht="21" customHeight="1">' + cells + '</row>');
    }

    const lastRow = Math.max(1, records.length + 1);
    const dimRef = 'A1:M' + lastRow;
    const colsXml = widths.map((w, idx) =>
      '<col min="' + (idx + 1) + '" max="' + (idx + 1) + '" width="' + w + '" customWidth="1"/>'
    ).join('');

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<dimension ref="' + dimRef + '"/>' +
      '<sheetViews>' +
        '<sheetView workbookViewId="0">' +
          '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
        '</sheetView>' +
      '</sheetViews>' +
      '<sheetFormatPr defaultRowHeight="21"/>' +
      '<cols>' + colsXml + '</cols>' +
      '<sheetData>' + rowsXml.join('') + '</sheetData>' +
      '<autoFilter ref="' + dimRef + '"/>' +
      '</worksheet>';
  }

  // ---------- Đóng gói ZIP chuẩn PKZIP (STORE) ----------
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function encodeUtf8(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let code = str.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
      } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
        const next = str.charCodeAt(++i);
        const cp = 0x10000 + (((code & 0x3FF) << 10) | (next & 0x3FF));
        out.push(
          0xF0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3F),
          0x80 | ((cp >> 6) & 0x3F),
          0x80 | (cp & 0x3F)
        );
      } else {
        out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    let out = '';
    let i = 0;
    while (i < bytes.length) {
      const b0 = bytes[i++];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
      } else if ((b0 & 0xE0) === 0xC0) {
        const b1 = bytes[i++] & 0x3F;
        out += String.fromCharCode(((b0 & 0x1F) << 6) | b1);
      } else if ((b0 & 0xF0) === 0xE0) {
        const b1 = bytes[i++] & 0x3F;
        const b2 = bytes[i++] & 0x3F;
        out += String.fromCharCode(((b0 & 0x0F) << 12) | (b1 << 6) | b2);
      } else {
        const b1 = bytes[i++] & 0x3F;
        const b2 = bytes[i++] & 0x3F;
        const b3 = bytes[i++] & 0x3F;
        const cp = (((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3) - 0x10000;
        out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
      }
    }
    return out;
  }

  function dosTimeDate(date) {
    const d = date || new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
    const dosDate = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
    return { dosTime, dosDate };
  }

  function makeZip(entries) {
    const { dosTime, dosDate } = dosTimeDate(new Date());
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (let i = 0; i < entries.length; i++) {
      const nameBytes = encodeUtf8(entries[i].name);
      const dataBytes = entries[i].data instanceof Uint8Array
        ? entries[i].data
        : encodeUtf8(entries[i].data);
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      localParts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + size;
    }

    let cdSize = 0;
    for (let i = 0; i < centralParts.length; i++) cdSize += centralParts[i].length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + cdSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < localParts.length; i++) {
      out.set(localParts[i], pos);
      pos += localParts[i].length;
    }
    for (let i = 0; i < centralParts.length; i++) {
      out.set(centralParts[i], pos);
      pos += centralParts[i].length;
    }
    out.set(eocd, pos);
    return out;
  }

  /**
   * Tạo file Excel (.xlsx) chia tự động thành nhiều sheet theo từng tháng (MM.YYYY),
   * sheet tháng mới nhất bên trái -> cũ dần về bên phải.
   */
  function buildXlsx(records, options) {
    const opts = options || {};
    let sheets;
    if (opts.splitByMonth === false) {
      const sheetName = String(opts.sheetName || formatMonthSheetName(monthKeyOf((records && records[0]) || null)))
        .replace(/[\[\]\*:\?\/\\]/g, '.')
        .trim()
        .slice(0, 31) || 'Sheet1';
      sheets = [{ sheetName: sheetName, records: (records || []).slice() }];
    } else {
      sheets = groupRecordsByMonthDesc(records || []);
      if (!sheets.length) {
        const nowKey = localDateKeyFromTs(Date.now()).slice(0, 7);
        sheets = [{ sheetName: formatMonthSheetName(nowKey), records: [] }];
      }
    }

    // Đảm bảo tên sheet không trùng và hợp lệ <= 31 ký tự
    const usedNames = new Set();
    for (let i = 0; i < sheets.length; i++) {
      let base = String(sheets[i].sheetName || ('Sheet' + (i + 1)))
        .replace(/[\[\]\*:\?\/\\]/g, '.')
        .trim()
        .slice(0, 31) || ('Sheet' + (i + 1));
      let name = base;
      let suffix = 2;
      while (usedNames.has(name.toUpperCase())) {
        const tag = '_' + suffix++;
        name = base.slice(0, 31 - tag.length) + tag;
      }
      usedNames.add(name.toUpperCase());
      sheets[i].sheetName = name;
    }

    const sheetOverrides = sheets.map((_, i) =>
      '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    ).join('');

    const contentTypes =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheetOverrides +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    const rootRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    const sheetsXml = sheets.map((sh, i) =>
      '<sheet name="' + xmlEsc(sh.sheetName) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'
    ).join('');

    const workbook =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' + sheetsXml + '</sheets>' +
      '</workbook>';

    const styleRelId = 'rId' + (sheets.length + 1);
    const sheetRelsXml = sheets.map((_, i) =>
      '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'
    ).join('');

    const workbookRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheetRelsXml +
        '<Relationship Id="' + styleRelId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    const entries = [
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
      { name: 'xl/styles.xml', data: buildStylesXml() }
    ];
    for (let i = 0; i < sheets.length; i++) {
      entries.push({
        name: 'xl/worksheets/sheet' + (i + 1) + '.xml',
        data: buildSheetXml(sheets[i].records)
      });
    }
    return makeZip(entries);
  }

  function uint8ToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  // ---------- Giải nén RFC 1951 (raw DEFLATE) thuần JS để đọc được mọi file .xlsx ----------
  const LEN_BASE  = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  const CL_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

  function buildHuffman(lengths, numSyms) {
    let maxBits = 0;
    const blCount = new Int32Array(16);
    for (let i = 0; i < numSyms; i++) {
      const l = lengths[i];
      if (l > maxBits) maxBits = l;
      if (l > 0) blCount[l]++;
    }
    const nextCode = new Int32Array(16);
    let code = 0;
    for (let bits = 1; bits <= maxBits; bits++) {
      code = (code + blCount[bits - 1]) << 1;
      nextCode[bits] = code;
    }
    const tableSize = 1 << maxBits;
    const table = new Int32Array(tableSize);
    table.fill(-1);
    for (let sym = 0; sym < numSyms; sym++) {
      const len = lengths[sym];
      if (!len) continue;
      let c = nextCode[len]++;
      // Đảo ngược bit để tra trực tiếp từ luồng LSB-first
      let rev = 0;
      for (let b = 0; b < len; b++) {
        rev = (rev << 1) | ((c >>> b) & 1);
      }
      const entry = (sym << 5) | len;
      const step = 1 << len;
      for (let idx = rev; idx < tableSize; idx += step) {
        table[idx] = entry;
      }
    }
    return { table: table, mask: tableSize - 1, maxBits: maxBits };
  }

  const FIXED_LIT_HUFF = (function () {
    const lens = new Uint8Array(288);
    for (let i = 0; i <= 143; i++) lens[i] = 8;
    for (let i = 144; i <= 255; i++) lens[i] = 9;
    for (let i = 256; i <= 279; i++) lens[i] = 7;
    for (let i = 280; i <= 287; i++) lens[i] = 8;
    return buildHuffman(lens, 288);
  })();

  const FIXED_DIST_HUFF = (function () {
    const lens = new Uint8Array(32);
    lens.fill(5);
    return buildHuffman(lens, 32);
  })();

  function inflateRaw(src) {
    let pos = 0;
    let bitBuf = 0;
    let bitCnt = 0;

    function needBits(n) {
      while (bitCnt < n) {
        if (pos >= src.length) throw new Error('Dữ liệu nén bị cắt cụt.');
        bitBuf |= src[pos++] << bitCnt;
        bitCnt += 8;
      }
    }

    function readBits(n) {
      if (n === 0) return 0;
      needBits(n);
      const val = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCnt -= n;
      return val;
    }

    function readSym(huff) {
      while (bitCnt < huff.maxBits && pos < src.length) {
        bitBuf |= src[pos++] << bitCnt;
        bitCnt += 8;
      }
      const entry = huff.table[bitBuf & huff.mask];
      if (entry < 0) throw new Error('Mã Huffman không hợp lệ.');
      const len = entry & 31;
      if (len > bitCnt) throw new Error('Thiếu bit giải nén.');
      bitBuf >>>= len;
      bitCnt -= len;
      return entry >>> 5;
    }

    let out = new Uint8Array(Math.max(1024, src.length * 3));
    let outPos = 0;

    function ensureOut(extra) {
      if (outPos + extra <= out.length) return;
      let cap = out.length;
      while (cap < outPos + extra) cap *= 2;
      const next = new Uint8Array(cap);
      next.set(out.subarray(0, outPos));
      out = next;
    }

    let bfinal = 0;
    while (!bfinal) {
      bfinal = readBits(1);
      const btype = readBits(2);
      if (btype === 0) {
        bitBuf = 0;
        bitCnt = 0;
        if (pos + 4 > src.length) throw new Error('Khối dữ liệu ZIP lỗi.');
        const len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        ensureOut(len);
        out.set(src.subarray(pos, pos + len), outPos);
        pos += len;
        outPos += len;
      } else if (btype === 1 || btype === 2) {
        let litHuff = FIXED_LIT_HUFF;
        let distHuff = FIXED_DIST_HUFF;
        if (btype === 2) {
          const hlit = readBits(5) + 257;
          const hdist = readBits(5) + 1;
          const hclen = readBits(4) + 4;
          const clLens = new Uint8Array(19);
          for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = readBits(3);
          const clHuff = buildHuffman(clLens, 19);
          const total = hlit + hdist;
          const allLens = new Uint8Array(total);
          let idx = 0;
          while (idx < total) {
            const sym = readSym(clHuff);
            if (sym < 16) {
              allLens[idx++] = sym;
            } else if (sym === 16) {
              const rep = readBits(2) + 3;
              const prev = idx > 0 ? allLens[idx - 1] : 0;
              for (let r = 0; r < rep && idx < total; r++) allLens[idx++] = prev;
            } else if (sym === 17) {
              const rep = readBits(3) + 3;
              idx += rep;
            } else {
              const rep = readBits(7) + 11;
              idx += rep;
            }
          }
          litHuff = buildHuffman(allLens.subarray(0, hlit), hlit);
          distHuff = buildHuffman(allLens.subarray(hlit, total), hdist);
        }

        while (true) {
          const sym = readSym(litHuff);
          if (sym < 256) {
            ensureOut(1);
            out[outPos++] = sym;
          } else if (sym === 256) {
            break;
          } else {
            const li = sym - 257;
            const length = LEN_BASE[li] + readBits(LEN_EXTRA[li]);
            const di = readSym(distHuff);
            const dist = DIST_BASE[di] + readBits(DIST_EXTRA[di]);
            ensureOut(length);
            for (let k = 0; k < length; k++) {
              out[outPos] = out[outPos - dist];
              outPos++;
            }
          }
        }
      } else {
        throw new Error('Định dạng nén DEFLATE không hỗ trợ.');
      }
    }
    return out.subarray(0, outPos);
  }

  function readZip(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

    // Tìm End of Central Directory (0x06054b50) từ cuối file
    let eocdPos = -1;
    const minPos = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= minPos; i--) {
      if (dv.getUint32(i, true) === 0x06054B50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos < 0) throw new Error('File không phải định dạng Excel (.xlsx) hợp lệ.');

    const totalEntries = dv.getUint16(eocdPos + 10, true);
    const cdOffset = dv.getUint32(eocdPos + 16, true);
    const files = new Map();
    let ptr = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > u8.length || dv.getUint32(ptr, true) !== 0x02014B50) break;
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localOffset = dv.getUint32(ptr + 42, true);
      const name = decodeUtf8(u8.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (localOffset + 30 > u8.length || dv.getUint32(localOffset, true) !== 0x04034B50) continue;
      const lhNameLen = dv.getUint16(localOffset + 26, true);
      const lhExtraLen = dv.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
      const rawSlice = u8.subarray(dataStart, dataStart + compSize);

      let content;
      if (method === 0) {
        content = rawSlice;
      } else if (method === 8) {
        content = inflateRaw(rawSlice);
      } else {
        continue;
      }
      files.set(name.replace(/^\/+/, ''), content);
    }
    return files;
  }

  // ---------- Phân tích XML của file Excel (.xlsx) để nhập & đồng bộ dữ liệu ----------
  function colLettersToIdx(letters) {
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function normHeader(s) {
    return String(s == null ? '' : s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseSharedStrings(xml) {
    const list = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(xml)) !== null) {
      let text = '';
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tm;
      while ((tm = tRe.exec(m[1])) !== null) {
        text += xmlUnesc(tm[1]);
      }
      list.push(text);
    }
    return list;
  }

  function parseWorksheetRows(xml, sharedStrings) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(xml)) !== null) {
      const cells = [];
      const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1] || '';
        const body = cm[2] || '';
        const refM = attrs.match(/\br="([A-Z]+)\d+"/);
        const colIdx = refM ? colLettersToIdx(refM[1]) : cells.length;
        const typeM = attrs.match(/\bt="([^"]+)"/);
        const type = typeM ? typeM[1] : '';

        let val = '';
        if (type === 'inlineStr') {
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          let tm;
          while ((tm = tRe.exec(body)) !== null) val += xmlUnesc(tm[1]);
        } else if (type === 's') {
          const vm = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          if (vm) {
            const idx = parseInt(vm[1].trim(), 10);
            if (!isNaN(idx) && idx >= 0 && idx < sharedStrings.length) val = sharedStrings[idx];
          }
        } else {
          const vm = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          if (vm) val = xmlUnesc(vm[1]).trim();
        }
        cells[colIdx] = val;
      }
      if (cells.length) rows.push(cells);
    }
    return rows;
  }

  function excelSerialToDate(serial) {
    const num = Number(serial);
    if (!isFinite(num) || num < 20000 || num > 80000) return null;
    // Excel epoch 1899-12-30 (tính luôn lỗi năm nhuận 1900 của Excel)
    const ms = Math.round((num - 25569) * 86400 * 1000);
    const utc = new Date(ms);
    if (isNaN(utc.getTime())) return null;
    return new Date(
      utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(),
      utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds()
    );
  }

  function parseDateCellToVN(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(s) || /^\d{8}$/.test(s)) {
      return formatDateVN(s);
    }
    if (/^\d+(\.\d+)?$/.test(s)) {
      const d = excelSerialToDate(s);
      if (d) return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
    }
    return s;
  }

  function parseDateTimeToTs(raw, sheetName) {
    const s = String(raw == null ? '' : raw).trim();
    if (s) {
      // dd/MM/yyyy HH:mm(:ss)
      let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
      if (m) {
        const d = new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
        if (!isNaN(d.getTime())) return d.getTime();
      }
      // yyyy-MM-dd HH:mm(:ss)
      m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
      if (m) {
        const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
        if (!isNaN(d.getTime())) return d.getTime();
      }
      // Excel numeric serial
      if (/^\d+(\.\d+)?$/.test(s)) {
        const d = excelSerialToDate(s);
        if (d) return d.getTime();
      }
    }
    // Dự phòng lấy tháng từ tên sheet MM.YYYY
    const sm = String(sheetName || '').match(/^(\d{2})\.(\d{4})$/);
    if (sm) {
      const d = new Date(+sm[2], +sm[1] - 1, 1, 8, 0, 0);
      if (!isNaN(d.getTime())) return d.getTime();
    }
    return Date.now();
  }

  function normalizeCccdImport(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    // Nếu bị Excel lưu nhầm thành số khoa học hoặc mất số 0 đầu (11 chữ số -> bù số 0 đầu)
    if (/^\d{11}$/.test(s)) s = '0' + s;
    return s;
  }

  function normalizePhoneImport(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    // Nếu file bị người dùng chỉnh trong Excel làm mất số 0 đầu của số di động VN 9 chữ số
    if (/^[35789]\d{8}$/.test(s)) s = '0' + s;
    return s;
  }

  function mapColumnsFromHeader(headerRow) {
    const map = {};
    for (let i = 0; i < headerRow.length; i++) {
      const h = normHeader(headerRow[i]);
      if (!h) continue;
      if (h.indexOf('can cuoc') !== -1 || h.indexOf('so cccd') !== -1 || h === 'cccd') map.cccd = i;
      else if (h.indexOf('cmnd') !== -1) map.cmnd = i;
      else if (h.indexOf('ho va ten') !== -1 || h === 'ho ten') map.fullName = i;
      else if (h.indexOf('ngay sinh') !== -1) map.dob = i;
      else if (h.indexOf('gioi tinh') !== -1) map.gender = i;
      else if (h.indexOf('thuong tru') !== -1 || h.indexOf('dia chi') !== -1) map.address = i;
      else if (h.indexOf('ngay cap') !== -1) map.issueDate = i;
      else if (h.indexOf('dien thoai') !== -1 || h === 'sdt') map.phone = i;
      else if (h.indexOf('hon nhan') !== -1) map.marital = i;
      else if (h.indexOf('nha thau') !== -1) map.contractor = i;
      else if (h.indexOf('ghi chu') !== -1) map.note = i;
      else if (h.indexOf('thoi gian') !== -1) map.scanTime = i;
    }
    return map;
  }

  /**
   * Đọc file Excel (.xlsx) — hỗ trợ nhiều sheet MM.YYYY và cả mẫu 13 cột lẫn mẫu 9 cột cũ.
   * Trả về { records: [...], sheetsRead: number }.
   */
  function parseXlsx(bytes) {
    const files = readZip(bytes);
    const sharedStrings = files.has('xl/sharedStrings.xml')
      ? parseSharedStrings(decodeUtf8(files.get('xl/sharedStrings.xml')))
      : [];

    // Đọc danh sách sheet từ xl/workbook.xml & xl/_rels/workbook.xml.rels
    const relMap = new Map();
    if (files.has('xl/_rels/workbook.xml.rels')) {
      const relXml = decodeUtf8(files.get('xl/_rels/workbook.xml.rels'));
      const relRe = /<Relationship\b([^>]+)\/?>/g;
      let rm;
      while ((rm = relRe.exec(relXml)) !== null) {
        const idM = rm[1].match(/\bId="([^"]+)"/);
        const tgtM = rm[1].match(/\bTarget="([^"]+)"/);
        if (idM && tgtM) {
          let target = tgtM[1].replace(/^\/+/, '');
          if (target.indexOf('xl/') !== 0) target = 'xl/' + target;
          relMap.set(idM[1], target);
        }
      }
    }

    const sheetList = [];
    if (files.has('xl/workbook.xml')) {
      const wbXml = decodeUtf8(files.get('xl/workbook.xml'));
      const shRe = /<sheet\b([^>]+)\/?>/g;
      let sm;
      while ((sm = shRe.exec(wbXml)) !== null) {
        const nameM = sm[1].match(/\bname="([^"]+)"/);
        const ridM = sm[1].match(/\br:id="([^"]+)"/);
        const path = ridM && relMap.has(ridM[1]) ? relMap.get(ridM[1]) : null;
        if (path && files.has(path)) {
          sheetList.push({ name: nameM ? xmlUnesc(nameM[1]) : '', path: path });
        }
      }
    }
    if (!sheetList.length) {
      files.forEach((_, path) => {
        if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(path)) {
          sheetList.push({ name: '', path: path });
        }
      });
    }

    const out = [];
    let sheetsRead = 0;

    for (let s = 0; s < sheetList.length; s++) {
      const sh = sheetList[s];
      const xml = decodeUtf8(files.get(sh.path));
      const rows = parseWorksheetRows(xml, sharedStrings);
      if (rows.length < 2) continue;

      const colMap = mapColumnsFromHeader(rows[0]);
      if (colMap.cccd === undefined || colMap.fullName === undefined) continue;
      sheetsRead++;

      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const cccd = normalizeCccdImport(row[colMap.cccd]);
        const fullName = String(row[colMap.fullName] || '').trim();
        if (!cccd && !fullName) continue;

        const cmnd = colMap.cmnd !== undefined ? String(row[colMap.cmnd] || '').trim() : '';
        const dob = colMap.dob !== undefined ? parseDateCellToVN(row[colMap.dob]) : '';
        const gender = colMap.gender !== undefined ? String(row[colMap.gender] || '').trim() : '';
        const address = colMap.address !== undefined ? String(row[colMap.address] || '').trim() : '';
        const issueDate = colMap.issueDate !== undefined ? parseDateCellToVN(row[colMap.issueDate]) : '';
        const phone = colMap.phone !== undefined ? normalizePhoneImport(row[colMap.phone]) : '';
        const maritalRaw = colMap.marital !== undefined ? String(row[colMap.marital] || '').trim() : '';
        const marital = (maritalRaw === 'Độc thân' || maritalRaw === 'Đã kết hôn') ? maritalRaw : '';
        const contractor = colMap.contractor !== undefined ? String(row[colMap.contractor] || '').trim() : '';
        const note = colMap.note !== undefined ? String(row[colMap.note] || '').trim() : '';
        const ts = parseDateTimeToTs(colMap.scanTime !== undefined ? row[colMap.scanTime] : '', sh.name);
        const dateKey = localDateKeyFromTs(ts);

        out.push({
          ts: ts,
          dateKey: dateKey,
          source: 'qr',
          f: [cccd, cmnd, fullName, dob, gender, address, issueDate],
          phone: phone,
          marital: marital,
          contractor: contractor,
          note: note
        });
      }
    }

    return { records: out, sheetsRead: sheetsRead };
  }

  return {
    HEADERS: HEADERS,
    formatDateVN: formatDateVN,
    formatDateTimeVN: formatDateTimeVN,
    monthKeyOf: monthKeyOf,
    formatMonthSheetName: formatMonthSheetName,
    groupRecordsByMonthDesc: groupRecordsByMonthDesc,
    buildXlsx: buildXlsx,
    parseXlsx: parseXlsx,
    uint8ToBase64: uint8ToBase64
  };
});
