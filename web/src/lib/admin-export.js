// Admin Excel export: builds a real .xlsx (Office Open XML) in the browser
// with zero dependencies. User data stays live in Neon; this is only a
// date-stamped snapshot the admin can keep in their private Google Drive.
// Secrets are stripped by key name before anything is written.

const SECRET_KEY = /(password|passwd|pin|api[_-]?key|secret|token(?!s)|access[_-]?token|refresh|authorization|credential|private[_-]?key|hash)/i;
// Note: tokens_in/tokens_out/total_tokens are usage counts, not secrets.
const SAFE_TOKEN_KEYS = new Set(["tokens_in", "tokens_out", "total_tokens", "total_tokens_in", "total_tokens_out", "tokens", "token_count"]);

export function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!SAFE_TOKEN_KEYS.has(k) && SECRET_KEY.test(k)) continue;
      out[k] = sanitize(v);
    }
    return out;
  }
  return value;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colName = (i) => { let s = ""; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

function sheetXml(rows) {
  const body = rows.map((row, r) => {
    const cells = row.map((v, c) => {
      if (v === null || v === undefined || v === "") return "";
      const ref = `${colName(c)}${r + 1}`;
      if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
      if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join("");
    return `<row r="${r + 1}">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

// CRC32 + stored (uncompressed) ZIP — valid .xlsx container, no deps.
const CRC_TABLE = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zipStore(files) {
  const enc = new TextEncoder();
  const chunks = []; const central = []; let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name); const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

export function buildXlsx(sheets) {
  // sheets: [{name, rows: [[cell,...],...]}]
  const names = sheets.map((s, i) => (s.name || `Sheet${i + 1}`).slice(0, 31));
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`;
  return zipStore([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rels },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: wbRels },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows || []) })),
  ]);
}

const flatRows = (obj, prefix = "") => {
  const rows = [];
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) rows.push(...flatRows(v, key));
    else if (Array.isArray(v)) rows.push([key, JSON.stringify(v)]);
    else rows.push([key, v ?? ""]);
  }
  return rows;
};

export function buildAdminSheets({ dashboard, users, usersTotal, requests, requestsTotal, usage, cache, exportedAt }) {
  const d = sanitize(dashboard || {}); const u = sanitize(users || []); const r = sanitize(requests || []);
  const t = sanitize(usage || {}); const c = cache ? sanitize(cache) : null;
  const summary = [
    ["ThinkBuddy admin export", exportedAt],
    ["Source", "Neon (live user data stays in Neon; this file is a snapshot for private Google Drive)"],
    ["Users exported", u.length], ["Users total", usersTotal ?? u.length],
    ["Requests exported", r.length], ["Requests total", requestsTotal ?? r.length],
    ["Total tokens (30d)", t.total_tokens ?? ""], ["Est. cost USD (30d)", t.estimated_cost_usd ?? ""],
    ["Est. cost BDT (30d)", t.estimated_cost_bdt ?? ""],
    [], ["Dashboard", ""], ...flatRows(d),
  ];
  const userRows = [["id", "display_name", "email", "role", "class_level", "status", "is_demo", "auth_provider", "onboarding_completed", "created_at", "last_active_at"],
    ...u.map((x) => [x.id, x.display_name, x.email, x.role, x.class_level, x.status, x.is_demo, x.auth_provider, x.onboarding_completed, x.created_at, x.last_active_at])];
  const reqRows = [["created_at", "user_name", "user_email", "role", "subject", "message_preview", "model", "tokens_in", "tokens_out", "total_tokens", "latency_ms", "retrieval_confidence"],
    ...r.map((x) => [x.created_at, x.user_name, x.user_email, x.role, x.subject, x.content_preview, x.model, x.tokens_in, x.tokens_out, x.total_tokens, x.latency_ms, x.retrieval_confidence])];
  const tokenRows = [["metric", "value"], ...flatRows(t)];
  const cacheRows = c ? [["metric", "value"], ...flatRows(c)]
    : [["cache", "Cache stats endpoint not available yet — sheet will fill automatically once Buddy answer cache ships."]];
  return [
    { name: "Summary", rows: summary },
    { name: "Users", rows: userRows },
    { name: "Requests", rows: reqRows },
    { name: "Token Usage", rows: tokenRows },
    { name: "Cache", rows: cacheRows },
  ];
}
