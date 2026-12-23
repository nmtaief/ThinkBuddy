import test from "node:test";
import assert from "node:assert/strict";
import { buildAdminSheets, buildXlsx, sanitize } from "../../src/lib/admin-export.js";

test("admin export strips secrets, keeps token counts", () => {
  const clean = sanitize({ api_key: "sk-x", pin: "1", password_hash: "h", tokens_in: 5, total_tokens: 9, nested: { access_token: "t", model: "deepseek-chat" } });
  assert.deepEqual(clean, { tokens_in: 5, total_tokens: 9, nested: { model: "deepseek-chat" } });
});

test("admin export sheets + xlsx container", () => {
  const sheets = buildAdminSheets({
    dashboard: { users_count: 1 }, users: [{ id: "1", display_name: "A", email: "a@example.com" }], usersTotal: 1,
    requests: [{ user_name: "A", content_preview: "hi", total_tokens: 3 }], requestsTotal: 1,
    usage: { total_tokens: 3 }, cache: null, exportedAt: "2026-12-23",
  });
  assert.deepEqual(sheets.map((s) => s.name), ["Summary", "Users", "Requests", "Token Usage", "Cache"]);
  const bytes = buildXlsx(sheets);
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b); // PK zip signature
  assert.ok(bytes.length > 1000);
});
