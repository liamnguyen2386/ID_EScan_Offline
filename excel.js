// ID EScan — Bộ xuất file Excel (.xlsx) thuần JavaScript, hoạt động hoàn toàn ngoại tuyến.
// Tạo file OpenXML (.xlsx) chuẩn ECMA-376, giữ nguyên số 0 ở đầu cho CCCD/CMND/Số điện thoại và định dạng ngày dd/MM/yyyy.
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

  function xmlEsc(s) {
    return String(s == null ? '' : s)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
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
        // 0: Mặc định
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        // 1: Tiêu đề cột (chữ trắng đậm, nền xanh thương hiệu)
        '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="center" vertical="center" wrapText="1"/>' +
        '</xf>' +
        // 2: Văn bản căn trái, định dạng Text (@) để giữ số 0 ở đầu (CCCD, SĐT, CMND, Họ tên, Nhà thầu)
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="left" vertical="center"/>' +
        '</xf>' +
        // 3: Văn bản căn giữa, định dạng Text (@) cho Ngày sinh, Giới tính, Ngày cấp, Hôn nhân, Thời gian quét
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="center" vertical="center"/>' +
        '</xf>' +
        // 4: Số nguyên căn giữa cho STT
        '<xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">' +
          '<alignment horizontal="center" vertical="center"/>' +
        '</xf>' +
        // 5: Văn bản căn trái có xuống dòng cho Địa chỉ thường trú và Ghi chú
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

    // Dòng 1: Tiêu đề
    let headerCells = '';
    for (let c = 0; c < HEADERS.length; c++) {
      headerCells += textCell(COL_LETTERS[c] + '1', HEADERS[c], 1);
    }
    rowsXml.push('<row r="1" ht="26" customHeight="1">' + headerCells + '</row>');

    // Các dòng dữ liệu theo thứ tự A -> M
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const f = Array.isArray(rec.f) ? rec.f : [];
      const rowNum = i + 2;
      const vals = [
        i + 1,                                 // A: STT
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

  // ---------- Đóng gói ZIP chuẩn PKZIP (STORE, không cần thư viện ngoài) ----------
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

  function buildXlsx(records, options) {
    const opts = options || {};
    const sheetName = String(opts.sheetName || 'Danh sách CCCD')
      .replace(/[\[\]\*:\?\/\\]/g, ' ')
      .trim()
      .slice(0, 31) || 'Sheet1';

    const contentTypes =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    const rootRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    const workbook =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
          '<sheet name="' + xmlEsc(sheetName) + '" sheetId="1" r:id="rId1"/>' +
        '</sheets>' +
      '</workbook>';

    const workbookRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    return makeZip([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
      { name: 'xl/styles.xml', data: buildStylesXml() },
      { name: 'xl/worksheets/sheet1.xml', data: buildSheetXml(records || []) }
    ]);
  }

  function uint8ToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  return {
    HEADERS: HEADERS,
    formatDateVN: formatDateVN,
    formatDateTimeVN: formatDateTimeVN,
    buildXlsx: buildXlsx,
    uint8ToBase64: uint8ToBase64
  };
});
