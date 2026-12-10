// CSV/TSV パーサと最小限の XLSX ライタ（外部ライブラリ不要）。
"use strict";

// ---------- テキストのデコード ----------

// encoding: "auto" | "utf-8" | "shift_jis"
function decodeText(buffer, encoding) {
  const bytes = new Uint8Array(buffer);
  if (encoding === "auto") {
    // Excel の「Unicode テキスト」は BOM 付き UTF-16
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder("utf-16be").decode(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes); // BOM は自動で除去される
    } catch (e) {
      if (e instanceof RangeError) throw e; // 巨大ファイル。呼び出し側でメッセージ化する
      return new TextDecoder("shift_jis").decode(bytes);
    }
  }
  return new TextDecoder(encoding).decode(bytes);
}

// ---------- CSV/TSV パース (RFC 4180 準拠、引用符内の改行・区切りに対応) ----------

function detectDelimiter(fileName, text) {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "tsv" || ext === "tab") return "\t";
  if (ext === "csv") return ",";
  const firstLine = text.slice(0, 65536).split(/\r?\n/, 1)[0];
  return (firstLine.split("\t").length > firstLine.split(",").length) ? "\t" : ",";
}

function lineNumberAt(text, pos) {
  let line = 1;
  for (let k = text.indexOf("\n"); k !== -1 && k < pos; k = text.indexOf("\n", k + 1)) line++;
  return line;
}

// 1 行ずつ返すジェネレータ（巨大ファイルでも行配列を丸ごと持たない）
function* iterRows(text, delimiter) {
  const d = delimiter.charCodeAt(0);
  const n = text.length;
  let row = [];
  let field = "";
  let inQuotes = false;
  let quoteStart = 0;
  let started = false; // 現在のレコードで何か読んだか ("" のみのレコードも保持するため)
  let i = 0;

  while (i < n) {
    started = true;
    if (inQuotes) {
      const q = text.indexOf('"', i);
      if (q === -1) {
        throw new Error(`${lineNumberAt(text, quoteStart)} 行目の引用符 (") が閉じられていません。` +
          "ファイルが壊れているか、値の先頭に単独の引用符があります。");
      }
      field += text.slice(i, q);
      if (text[q + 1] === '"') { field += '"'; i = q + 2; }
      else { inQuotes = false; i = q + 1; }
      continue;
    }
    const code = text.charCodeAt(i);
    if (code === 34 && field === "") { inQuotes = true; quoteStart = i; i++; continue; }
    if (code === d) { row.push(field); field = ""; i++; continue; }
    if (code === 13 || code === 10) {
      row.push(field); yield row; row = []; field = ""; started = false;
      i += (code === 13 && text.charCodeAt(i + 1) === 10) ? 2 : 1;
      continue;
    }
    let j = i + 1; // 通常の文字は区切り・改行まで一気に進める
    for (let c = text.charCodeAt(j); j < n && c !== d && c !== 10 && c !== 13; c = text.charCodeAt(++j));
    field += text.slice(i, j);
    i = j;
  }
  // 末尾に改行がない最終行
  if (started) { row.push(field); yield row; }
}

function parseDelimited(text, delimiter) {
  return [...iterRows(text, delimiter)];
}

// ---------- XLSX 生成 ----------

const MAX_ROWS = 1048576;
const MAX_COLS = 16384;
const MAX_CELL_CHARS = 32767;
const CHUNK_CHARS = 1 << 20; // シート XML を 1M 文字ずつ作って圧縮に流す

// 先頭ゼロ ("007") や 16 桁以上 (精度落ち) は文字列のまま残す
const NUMBER_RE = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
function looksNumeric(s) {
  if (!NUMBER_RE.test(s)) return false;
  const mantissa = s.split(/[eE]/)[0];
  if (mantissa.replace(/[^0-9]/g, "").length > 15) return false;
  // Excel の数値範囲外 (1e999 → Infinity、1e-999 → 0 など) は文字列のまま
  const abs = Math.abs(Number(s));
  if (abs === 0) return !/[1-9]/.test(mantissa);
  return abs >= 2.2250738585072014e-308 && abs <= 9.99999999999999e307;
}

const XML_BAD_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g; // XML 1.0 で使えない文字
function xmlEscape(s) {
  return s.replace(XML_BAD_CHARS, "")
    // "_x0041_" のような並びは、表計算ソフトが文字コード指定 ("A") として解釈してしまう。
    // 先頭の "_" を "_x005F_" (= "_" の指定) にして、文字列として保つ
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function colName(index) { // 0 -> A, 25 -> Z, 26 -> AA
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

// Excel のシート名規則: 31 文字以内、[]:*?/\ 不可、前後に ' 不可、予約名 "History" 不可
function sheetNameFrom(fileName) {
  const cleaned = fileName
    .replace(/\.[^.]*$/, "")
    .replace(/[\u0000-\u001F]/g, "")
    .replace(/[\[\]:*?\/\\]/g, "_");
  let name = "";
  for (const ch of cleaned) { // コードポイント単位で切り、サロゲートペアを壊さない
    if (name.length + ch.length > 31) break;
    name += ch;
  }
  name = name.replace(/^'+|'+$/g, "");
  if (name === "") return "Sheet1";
  if (name.toLowerCase() === "history") return name + "_";
  return name;
}

function* sheetXmlChunks(rows, convertNumbers, stats) {
  let buf = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'];
  let size = 0;
  let r = 0;
  for (const row of rows) {
    r++;
    if (r > MAX_ROWS) throw new Error(`行数が Excel の上限 (${MAX_ROWS}) を超えています`);
    if (row.length > MAX_COLS) throw new Error(`${r} 行目の列数が Excel の上限 (${MAX_COLS}) を超えています`);
    buf.push(`<row r="${r}">`);
    for (let c = 0; c < row.length; c++) {
      const v = row[c];
      if (v === "") continue;
      const ref = colName(c) + r;
      let cell;
      if (convertNumbers && looksNumeric(v)) {
        cell = `<c r="${ref}"><v>${v}</v></c>`;
      } else {
        if (v.length > MAX_CELL_CHARS) {
          throw new Error(`${r} 行目 ${colName(c)} 列のセルが Excel の上限 (${MAX_CELL_CHARS} 文字) を超えています` +
            `（${v.length} 文字）。引用符の閉じ忘れの可能性があります。`);
        }
        cell = `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`;
      }
      buf.push(cell);
      size += cell.length;
    }
    buf.push("</row>");
    if (size >= CHUNK_CHARS) { yield buf.join(""); buf = []; size = 0; }
  }
  stats.rowCount = r;
  buf.push("</sheetData></worksheet>");
  yield buf.join("");
}

function buildXlsxEntries(rows, sheetName, convertNumbers, stats) {
  return [
    ["[Content_Types].xml", [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '</Types>']],
    ["_rels/.rels", [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>']],
    ["xl/workbook.xml", [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`]],
    ["xl/_rels/workbook.xml.rels", [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '</Relationships>']],
    ["xl/worksheets/sheet1.xml", sheetXmlChunks(rows, convertNumbers, stats)],
  ];
}

// ---------- ZIP 書き出し (ストリーミング: データディスクリプタ方式) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32Update(crc, bytes) {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return crc;
}

// chunks (文字列の iterable) を UTF-8 化 → CRC 計算 → deflate して返す
async function deflateChunks(chunks) {
  const enc = new TextEncoder();
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();
  const compressed = [];
  let compSize = 0;
  const drain = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      compressed.push(value);
      compSize += value.length;
    }
  })();

  let crc = 0xFFFFFFFF;
  let size = 0;
  try {
    for (const s of chunks) {
      const bytes = enc.encode(s);
      crc = crc32Update(crc, bytes);
      size += bytes.length;
      await writer.write(bytes);
    }
    await writer.close();
    await drain;
  } catch (e) {
    try { await writer.abort(e); } catch { /* 無視 */ }
    await drain.catch(() => {});
    throw e;
  }
  if (size > 0xFFFFFFFF || compSize > 0xFFFFFFFF) throw new Error("出力が ZIP の 4GB 制限を超えました");
  return { compressed, compSize, size, crc: (crc ^ 0xFFFFFFFF) >>> 0 };
}

async function zip(entries) {
  const enc = new TextEncoder();
  const out = [];
  const central = [];
  let offset = 0;

  for (const [name, chunks] of entries) {
    const nameBytes = enc.encode(name);

    const local = new DataView(new ArrayBuffer(30)); // サイズ・CRC は後続のデータディスクリプタに書く
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0808, true);     // bit3: データディスクリプタ, bit11: UTF-8 ファイル名
    local.setUint16(8, 8, true);          // deflate
    local.setUint16(12, 0x21, true);      // date (1980-01-01)
    local.setUint16(26, nameBytes.length, true);
    out.push(new Uint8Array(local.buffer), nameBytes);

    const { compressed, compSize, size, crc } = await deflateChunks(chunks);
    out.push(...compressed);

    const dd = new DataView(new ArrayBuffer(16));
    dd.setUint32(0, 0x08074b50, true);
    dd.setUint32(4, crc, true);
    dd.setUint32(8, compSize, true);
    dd.setUint32(12, size, true);
    out.push(new Uint8Array(dd.buffer));

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0808, true);
    cd.setUint16(10, 8, true);
    cd.setUint16(14, 0x21, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, compSize, true);
    cd.setUint32(24, size, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);

    offset += 30 + nameBytes.length + compSize + 16;
    if (offset > 0xFFFFFFFF) throw new Error("出力が ZIP の 4GB 制限を超えました");
  }

  const cdSize = central.reduce((s, b) => s + b.length, 0);
  const count = entries.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);

  return new Blob([...out, ...central, new Uint8Array(end.buffer)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

// ---------- 公開 API ----------

// options: { encoding: "auto"|"utf-8"|"shift_jis", delimiter: "auto"|","|"\t", convertNumbers: boolean }
async function convertToXlsx(fileName, buffer, options) {
  let text;
  try {
    text = decodeText(buffer, options.encoding);
  } catch (e) {
    if (e instanceof RangeError) throw new Error("ファイルが大きすぎます（約 500MB 以上は変換できません）");
    throw e;
  }
  const delimiter = options.delimiter === "auto" ? detectDelimiter(fileName, text) : options.delimiter;
  const stats = { rowCount: 0 };
  const entries = buildXlsxEntries(iterRows(text, delimiter), sheetNameFrom(fileName), options.convertNumbers, stats);
  const blob = await zip(entries);
  return { blob, rowCount: stats.rowCount };
}

globalThis.CsvToXlsx = { convertToXlsx, parseDelimited, detectDelimiter, looksNumeric, sheetNameFrom };
