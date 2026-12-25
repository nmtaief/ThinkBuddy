"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/Logo";
// @ts-ignore plain-JS module with unit tests
import { buildAdminSheets, buildXlsx } from "@/lib/admin-export";
import { applyTheme, initialTheme, readStoredTheme, Theme } from "@/lib/theme";

type Tab = "overview" | "users" | "requests" | "tokens" | "api" | "graph" | "system";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "overview", label: "Overview", icon: "◈" },
  { id: "users", label: "Users", icon: "◎" },
  { id: "requests", label: "Requests", icon: "☰" },
  { id: "tokens", label: "Token Usage", icon: "◐" },
  { id: "api", label: "API", icon: "⚿" },
  { id: "graph", label: "Graph", icon: "⬡" },
  { id: "system", label: "System", icon: "⚙" },
];
const fmt = (n: any) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-US"));
const cost = (usd: any, bdt?: any) => usd === null || usd === undefined ? "—" : `$${Number(usd).toFixed(4)} · ৳${Number(bdt ?? Number(usd) * 122).toFixed(2)}`;
const date = (v: any) => (v ? new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
async function getJson(url: string) {
  try {
    const r = await fetch(url, { cache: "no-store" });
    return r.ok ? await r.json().catch(() => null) : null;
  } catch { return null; }
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [pin, setPin] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [dash, setDash] = useState<any>(null); const [users, setUsers] = useState<any[]>([]); const [usersTotal, setUsersTotal] = useState(0);
  const [userQ, setUserQ] = useState(""); const [requests, setRequests] = useState<any>(null);
  const [usage, setUsage] = useState<any>(null); const [config, setConfig] = useState<any>(null);
  const [graph, setGraph] = useState<any>(null); const [system, setSystem] = useState<any>(null);
  const [notice, setNotice] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useEffect(() => { setTheme(readStoredTheme()); }, []);
  const toggleTheme = () => setTheme(prev => { const next = prev === "light" ? "dark" : "light";
    applyTheme(next, { persist: true }); return next; });
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const userQRef = useRef(""); userQRef.current = userQ;
  const tabRef = useRef<Tab>("overview"); tabRef.current = tab;
  const refreshingRef = useRef(false);
  // API form
  const [provider, setProvider] = useState("deepseek"); const [model, setModel] = useState("deepseek-chat");
  const [apiKey, setApiKey] = useState(""); const [temperature, setTemperature] = useState(0.3);
  const [buddyOn, setBuddyOn] = useState(true); const [rateLimitOn, setRateLimitOn] = useState(true);
  const [monthlyLimit, setMonthlyLimit] = useState(5); const [guardOn, setGuardOn] = useState(true);
  const [loginReminderOn, setLoginReminderOn] = useState(true);
  const [testResult, setTestResult] = useState("");

  const loadUsers = useCallback(async (q = "") => {
    const u = await getJson(`/api/admin/users?limit=100${q ? `&q=${encodeURIComponent(q)}` : ""}`);
    if (u) { setUsers(u?.users || (Array.isArray(u) ? u : [])); setUsersTotal(u?.total ?? (Array.isArray(u) ? u.length : 0)); }
    return !!u;
  }, []);
  // Refresh every section: overview, users, requests, tokens, api, graph, system.
  const load = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true; setRefreshing(true);
    try {
      const [d, r, t, c, g, s, usersOk] = await Promise.all([
        getJson("/api/admin/dashboard"), getJson("/api/admin/requests?limit=50"),
        getJson("/api/admin/token-usage?days=30"), getJson("/api/admin/ai-tutor/config"),
        getJson("/api/admin/graph"), getJson("/api/admin/system"),
        loadUsers(userQRef.current),
      ]);
      // Keep last good data for a section that failed instead of blanking it.
      if (d) setDash(d); if (r) setRequests(r); if (t) setUsage(t);
      if (g) setGraph(g); if (s) setSystem(s);
      if (c) {
        setConfig(c);
        // Don't clobber provider/model/temperature while editing the API tab.
        if (tabRef.current !== "api") {
          setProvider(["deepseek","openrouter","openai","groq","custom"].includes(c.llm_provider) && !(c.primary_model||"").startsWith("deepseek") ? c.llm_provider : "deepseek");
          setModel(c.primary_model || "deepseek-chat"); setTemperature(c.temperature ?? 0.3);
          const bc = c.buddy_controls || {}; setBuddyOn(bc.buddy_enabled ?? c.is_enabled ?? true);
          setRateLimitOn(bc.rate_limit_enabled ?? true); setMonthlyLimit(bc.monthly_limit_bdt ?? 5);
          setGuardOn(bc.exploit_guard_enabled ?? true); setLoginReminderOn(bc.login_reminder_enabled ?? true);
        }
      }
      const failed = [["Overview", d], ["Users", usersOk || null], ["Requests", r], ["Token Usage", t], ["API", c], ["Graph", g], ["System", s]]
        .filter(([, v]) => !v).map(([k]) => k);
      setLastRefreshed(new Date());
      setNotice(prev => failed.length ? `Refresh incomplete — could not load: ${failed.join(", ")}. Showing last good data for those sections.` : (prev.startsWith("Refresh incomplete") ? "" : prev));
    } finally {
      refreshingRef.current = false; setRefreshing(false);
    }
  }, [loadUsers]);
  useEffect(() => { fetch("/api/admin/verify-pin", { cache: "no-store" }).then(r => r.json()).then(j => { setAuthed(!!j.authenticated); if (j.authenticated) load(); }).catch(() => setAuthed(false)); }, [load]);

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    const r = await fetch("/api/admin/verify-pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
    setBusy(false);
    if (r.ok) { setAuthed(true); load(); } else setError((await r.json().catch(() => ({}))).error || "Invalid PIN");
  }
  async function saveApi() {
    setBusy(true); setNotice("");
    const body: any = { llm_provider: provider, primary_model: model, fallback_model: model, temperature, is_enabled: buddyOn,
      buddy_controls: { buddy_enabled: buddyOn, rate_limit_enabled: rateLimitOn, monthly_limit_bdt: monthlyLimit, exploit_guard_enabled: guardOn, login_reminder_enabled: loginReminderOn },
      api_base: provider === "deepseek" ? "https://api.deepseek.com" : provider === "openrouter" ? "https://openrouter.ai/api/v1" : config?.api_base || null };
    if (apiKey.trim()) body.api_key = apiKey.trim(); // blank = keep existing saved key
    const r = await fetch("/api/admin/ai-tutor/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (r.ok) { setConfig(j); setApiKey(""); setNotice("Saved. Buddy will use this provider/model/key from now (admin DB config has priority over Railway env)."); load(); }
    else setNotice(`Save failed: ${j?.detail?.message || j?.error?.message || r.status}`);
  }
  async function testApi() {
    setBusy(true); setTestResult("Testing…");
    const body: any = { provider, model, prompt: "Say hello in Bangla in one line." };
    if (apiKey.trim()) body.api_key = apiKey.trim();
    const r = await fetch("/api/admin/ai-tutor/test-llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    setTestResult(j.success ? `✅ ${j.model_used} · ${j.latency_ms}ms · ${j.tokens_in}+${j.tokens_out} tokens — ${j.content}` : `❌ ${j.error || `HTTP ${r.status}`}`);
  }

  const [exporting, setExporting] = useState(false);
  // Snapshot export for private Google Drive. Live user data stays in Neon;
  // the app holds no Google credentials, so this downloads a date-stamped
  // .xlsx the admin drops into Drive (never anyone-with-link: user data).
  async function exportExcel() {
    if (exporting) return;
    setExporting(true); setNotice("Building Excel export…");
    try {
      const pageAll = async (base: string, key: string) => {
        const rows: any[] = []; let total = 0;
        for (let offset = 0; offset < 2000; offset += 200) {
          const j = await getJson(`${base}${base.includes("?") ? "&" : "?"}limit=200&offset=${offset}`);
          if (!j) break;
          total = j.total ?? total;
          rows.push(...(j[key] || []));
          if (rows.length >= total || !(j[key] || []).length) break;
        }
        return { rows, total };
      };
      const [u, r, d, t, cache] = await Promise.all([
        pageAll("/api/admin/users", "users"), pageAll("/api/admin/requests", "requests"),
        getJson("/api/admin/dashboard"), getJson("/api/admin/token-usage?days=30"),
        getJson("/api/admin/answer-cache/stats"),
      ]);
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
      const sheets = buildAdminSheets({ dashboard: d, users: u.rows, usersTotal: u.total, requests: r.rows, requestsTotal: r.total, usage: t, cache, exportedAt: now.toISOString() });
      const bytes = buildXlsx(sheets);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `thinkbuddy-admin-${stamp}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setNotice(`Exported thinkbuddy-admin-${stamp}.xlsx (${u.rows.length} users, ${r.rows.length} requests; sheets: Summary, Users, Requests, Token Usage, Cache). Drop it into your private Google Drive — do not share anyone-with-link, it contains user emails/requests. No passwords, PIN or API keys are included.`);
    } catch { setNotice("Export failed — refresh and try again."); }
    finally { setExporting(false); }
  }
  const maxDay = useMemo(() => Math.max(1, ...(usage?.daily_trend || []).map((d: any) => d.total_tokens || 0)), [usage]);
  if (authed === null) return <div className="adm-center">Loading admin…<style>{CSS}</style></div>;
  if (!authed) return (
    <div className="adm-login"><style>{CSS}</style>
      <form onSubmit={login} className="adm-login-card">
        <Logo size={76} /><h1>ThinkBuddy Admin</h1><p>Server-verified PIN required</p>
        <input type="password" value={pin} onChange={e => setPin(e.target.value)} placeholder="Admin PIN" autoFocus />
        {error && <p className="adm-err">{error}</p>}
        <button disabled={busy} className="adm-btn primary wide">{busy ? "Checking…" : "Enter Admin"}</button>
        <Link href="/" className="adm-muted">← Back to ThinkBuddy</Link>
      </form>
    </div>);

  const g = graph || dash?.graph || {};
  const health = system?.health || dash?.health || {};
  const cards: [string, any, string][] = [
    ["Users", fmt(dash?.users_count), `${fmt(usersTotal)} listed`],
    ["Requests", fmt(dash?.requests_count), "chat messages"],
    ["Total tokens", fmt(dash?.tokens?.total_tokens), `in ${fmt(dash?.tokens?.tokens_in)} · out ${fmt(dash?.tokens?.tokens_out)}`],
    ["Est. cost (30d)", cost(usage?.estimated_cost_usd, usage?.estimated_cost_bdt), "USD · BDT (৳)"],
    ["Graph", `${fmt(g.nodes)} nodes`, `${fmt(g.edges)} edges · ${fmt(g.books_count ?? g.books)} books`],
    ["DeepSeek", dash?.deepseek?.configured ? "Configured" : "Not configured", `${dash?.deepseek?.model || model} · ${dash?.deepseek?.source || ""}`],
    ["Backend", health.core ? "Ready" : "Check", `Redis ${health.redis ? "healthy" : "check"} · DB ${health.database === false ? "check" : "ok"}`],
  ];
  return (
    <div className="adm"><style>{CSS}</style>
      <aside className="adm-side">
        <div className="adm-brand"><Logo size={44} /><div><b>ThinkBuddy</b><span>Admin Panel</span></div></div>
        <nav>{TABS.map(t => <button key={t.id} onClick={() => { setTab(t.id); load(); }} className={tab === t.id ? "active" : ""}><span>{t.icon}</span>{t.label}</button>)}</nav>
        <div className="adm-side-foot">
          <span className={dash?.deepseek?.configured ? "dot ok" : "dot bad"} /> DeepSeek {dash?.deepseek?.configured ? "on" : "off"}
          <button onClick={toggleTheme}>{theme === "light" ? "☾ Dark" : "☀ Light"}</button>
          <button onClick={load} disabled={refreshing}>{refreshing ? "↻ Refreshing…" : "↻ Refresh"}</button>
          <button onClick={exportExcel} disabled={exporting}>{exporting ? "Exporting…" : "⬇ Export to Drive Excel (.xlsx)"}</button>
          {lastRefreshed && <span>Updated {lastRefreshed.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
          <button onClick={async () => { await fetch("/api/admin/verify-pin", { method: "DELETE" }); setAuthed(false); }}>Logout</button>
          <Link href="/">← Site</Link>
        </div>
      </aside>
      <main className="adm-main">
        <header><h1>{TABS.find(t => t.id === tab)?.label}</h1><p>Competition control room · Dec 26</p></header>
        {notice && <div className="adm-notice">{notice}</div>}

        {tab === "overview" && <>
          <section className="adm-cards">{cards.map(([k, v, sub]) => <div className="adm-card" key={k}><span>{k}</span><b>{v}</b><small>{sub}</small></div>)}</section>
          <section className="adm-panel"><h2>Recent requests</h2><RequestTable rows={dash?.recent_requests || requests?.requests?.slice(0, 8) || []} /></section>
        </>}

        {tab === "users" && <section className="adm-panel">
          <div className="adm-row"><h2>Users ({fmt(usersTotal)})</h2>
            <form onSubmit={e => { e.preventDefault(); loadUsers(userQ); }}><input value={userQ} onChange={e => setUserQ(e.target.value)} placeholder="Search name, email, role…" /><button className="adm-btn">Search</button></form></div>
          <div className="adm-scroll"><table><thead><tr>{["Name", "Email", "Role", "Class", "Type", "Status", "Joined", "Last active"].map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{users.map(u => <tr key={u.id}><td><b>{u.display_name}</b><small>{u.id?.slice(0, 8)}…</small></td><td>{u.email || "—"}</td><td><span className="pill">{u.role}</span></td><td>{u.class_level ?? "—"}</td><td>{u.is_demo ? "Demo" : u.auth_provider || "—"}</td><td>{u.status}</td><td>{date(u.created_at)}</td><td>{date(u.last_active_at)}</td></tr>)}</tbody></table></div>
          {!users.length && <p className="adm-muted">No users found.</p>}
        </section>}

        {tab === "requests" && <section className="adm-panel"><h2>User requests ({fmt(requests?.total)})</h2>
          {requests?.note && <p className="adm-muted">{requests.note}</p>}<RequestTable rows={requests?.requests || []} full /></section>}

        {tab === "tokens" && <>
          <section className="adm-cards">
            {[["Total tokens (30d)", fmt(usage?.total_tokens)], ["Input", fmt(usage?.total_tokens_in)], ["Output", fmt(usage?.total_tokens_out)],
              ["Messages", fmt(usage?.total_messages)], ["Avg latency", usage?.average_latency_ms ? `${fmt(usage.average_latency_ms)}ms` : "—"],
              ["Est. cost", cost(usage?.estimated_cost_usd, usage?.estimated_cost_bdt)]].map(([k, v]) =>
              <div className="adm-card" key={k}><span>{k}</span><b>{v}</b></div>)}
          </section>
          {usage?.per_user_cost_limit && <section className="adm-panel"><h2>Per-user AI cost limit</h2>
            <p>৳{usage.per_user_cost_limit.limit_bdt_per_user_month} per user / month (demo ৳{usage.per_user_cost_limit.demo_limit_bdt_month}) · resets {usage.per_user_cost_limit.resets} · {fmt(usage.per_user_cost_limit.users_at_limit)} users at limit · max used ৳{usage.per_user_cost_limit.max_user_used_bdt} · ledger total ৳{usage.per_user_cost_limit.total_ledger_bdt}</p>
          </section>}
          <section className="adm-panel"><h2>Daily token usage</h2>
            {usage?.note && <p className="adm-muted">{usage.note}</p>}
            {(usage?.daily_trend || []).map((d: any) => <div className="bar-row" key={d.date}><span>{d.date}</span>
              <div className="bar"><i style={{ width: `${Math.max(2, (d.total_tokens / maxDay) * 100)}%` }} /></div><b>{fmt(d.total_tokens)}</b><span className="adm-muted">{cost(d.estimated_cost_usd, d.estimated_cost_bdt)}</span></div>)}
          </section>
          <section className="adm-panel"><h2>By provider / model</h2>
            {Object.entries(usage?.by_provider || {}).map(([k, v]: any) => <p key={k}><span className="pill">{k}</span> {fmt(v.total_tokens)} tokens · {fmt(v.messages)} messages · {cost(v.estimated_cost_usd, v.estimated_cost_bdt)}</p>)}
            {Object.entries(usage?.by_model || {}).map(([k, v]: any) => <p key={k} className="adm-muted">{k}: {fmt(v.total_tokens)} tokens · {cost(v.estimated_cost_usd, v.estimated_cost_bdt)}</p>)}
            {!usage?.total_messages && <p className="adm-muted">No usage yet — token counts appear after Buddy chats.</p>}
          </section>
        </>}

        {tab === "api" && <section className="adm-panel adm-form">
          <h2>API</h2>
          <p className="adm-muted">Saved here = stored in database (<code>ai_tutor_configs</code>), masked on display, and Buddy uses it first — priority over Railway <code>DEEPSEEK_API_KEY</code> env.
            Railway env key: <b>{dash?.deepseek?.env_configured ? "configured" : "not set"}</b> · Saved key: <b>{config?.has_api_key ? config.api_key_masked : "none"}</b></p>
          <label>Provider<select value={provider} onChange={e => { setProvider(e.target.value); if (e.target.value === "deepseek") setModel("deepseek-chat"); }}>
            <option value="deepseek">DeepSeek (primary)</option><option value="openrouter">OpenRouter</option><option value="openai">OpenAI</option><option value="groq">Groq</option><option value="custom">Custom (OpenAI-compatible)</option></select></label>
          <label>Model<input value={model} onChange={e => setModel(e.target.value)} placeholder="deepseek-chat" list="model-suggestions" />
            <datalist id="model-suggestions"><option value="deepseek-chat" /><option value="deepseek-reasoner" /></datalist>
            <small className="adm-muted">Suggested: deepseek-chat (fast, recommended). Free text allowed if your key has another model.</small></label>
          <label>API key<input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder={config?.has_api_key ? `Saved: ${config.api_key_masked} — leave blank to keep` : "Paste DeepSeek API key (sk-…)"} autoComplete="off" /></label>
          <label>Temperature: {temperature}<input type="range" min={0} max={2} step={0.1} value={temperature} onChange={e => setTemperature(Number(e.target.value))} /></label>
          <h3>Buddy controls</h3>
          <label><input type="checkbox" checked={buddyOn} onChange={e => setBuddyOn(e.target.checked)} /> Buddy enabled</label>
          <label><input type="checkbox" checked={rateLimitOn} onChange={e => setRateLimitOn(e.target.checked)} /> Rate limit (monthly cost cap)</label>
          <label>Monthly limit per user (৳)<input type="number" min={0} step={0.5} value={monthlyLimit} onChange={e => setMonthlyLimit(Number(e.target.value))} /></label>
          <label><input type="checkbox" checked={guardOn} onChange={e => setGuardOn(e.target.checked)} /> Exploit guard (prompt injection / token farming)</label>
          <label><input type="checkbox" checked={loginReminderOn} onChange={e => setLoginReminderOn(e.target.checked)} /> Login reminder for demo/guest Buddy</label>
          <div className="adm-row left"><button disabled={busy} onClick={saveApi} className="adm-btn primary">Save API settings</button>
            <button disabled={busy} onClick={testApi} className="adm-btn">Test connection</button></div>
          {testResult && <p className="adm-result">{testResult}</p>}
        </section>}

        {tab === "graph" && <>
          <section className="adm-cards">{[["Nodes", fmt(g.nodes)], ["Edges", fmt(g.edges)], ["Books", fmt(g.books_count ?? g.books)], ["Status", g.loaded ? "Loaded" : "Check"]].map(([k, v]) =>
            <div className="adm-card" key={k}><span>{k}</span><b>{v}</b></div>)}</section>
          <section className="adm-panel"><h2>Node types</h2>{Object.entries(g.by_type || {}).map(([k, v]: any) => <span className="pill" key={k}>{k}: {fmt(v)}</span>)}
            <p className="adm-muted">{g.reload || "Graph loads at backend startup from GRAPH_KB_URL."}</p></section>
          <section className="adm-panel"><h2>Books ({g.books?.length || 0})</h2><div className="book-grid">
            {(g.books || []).map((b: any) => <div key={b.id}><b>{b.name}</b><small>Class {b.class_level ?? "—"} · {b.subject || ""}</small></div>)}
          </div>{!g.books?.length && <p className="adm-muted">Book list unavailable from graph store.</p>}</section>
        </>}

        {tab === "system" && <section className="adm-panel"><h2>System health</h2>
          {Object.entries(health).map(([k, v]: any) => <p key={k}><span className={v ? "dot ok" : "dot bad"} /> {k}: <b>{v ? "ok" : "check"}</b></p>)}
          <p>DeepSeek env: <b>{system?.deepseek_env_configured ? "configured" : "not set"}</b> · GRAPH_KB_URL: <b>{system?.graph_kb_url_configured ? "configured" : "not set"}</b></p>
          <h2>Links</h2><div className="adm-row left">{Object.entries(system?.links || {}).map(([k, v]: any) =>
            <a key={k} href={v} target="_blank" rel="noreferrer" className="adm-btn">{k} ↗</a>)}</div>
        </section>}
      </main>
    </div>);
}
function RequestTable({ rows, full }: { rows: any[]; full?: boolean }) {
  if (!rows?.length) return <p className="adm-muted">No requests yet. They appear here after students chat with Buddy.</p>;
  return <div className="adm-scroll"><table><thead><tr>{["When", "User", "Role", "Message", "Model", "Tokens", "Latency"].map(h => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map(r => <tr key={r.id}><td>{date(r.created_at)}</td><td><b>{r.user_name}</b><small>{r.user_email || ""}</small></td>
      <td><span className="pill">{r.role}</span></td><td className="msg">{r.content_preview}</td><td>{r.model || "—"}</td>
      <td>{fmt(r.total_tokens)}<small>in {fmt(r.tokens_in)} · out {fmt(r.tokens_out)}</small></td><td>{r.latency_ms ? `${fmt(r.latency_ms)}ms` : "—"}</td></tr>)}</tbody></table></div>;
}
const CSS = `
.adm{display:flex;min-height:100vh;background:var(--tb-wash);color:var(--tb-ink);font-family:"Libre Franklin","Hind Siliguri",system-ui,sans-serif}
.adm-side{width:232px;flex:0 0 232px;background:#161613;color:#e3e3dd;padding:20px 14px;display:flex;flex-direction:column;gap:20px;position:sticky;top:0;height:100vh;box-sizing:border-box}
.adm-brand{display:flex;gap:10px;align-items:center;padding:4px 8px}.adm-brand b{display:block;font-size:17px}.adm-brand span{color:#a3a39b;font-size:12px}
.adm-side nav{display:grid;gap:4px}.adm-side nav button{display:flex;gap:10px;align-items:center;text-align:left;background:none;border:0;color:#aebbb0;padding:11px 12px;border-radius:12px;cursor:pointer;font-size:14px}
.adm-side nav button:hover{background:#2c2c2a}.adm-side nav button.active{background:#175c36;color:#ffffff;font-weight:700}
.adm-side-foot{margin-top:auto;display:grid;gap:8px;font-size:13px;color:#a3a39b}.adm-side-foot button:disabled{opacity:.55;cursor:wait}.adm-side-foot button,.adm-side-foot a{background:#2c2c2a;color:#e3e3dd;border:0;border-radius:10px;padding:9px;text-align:center;cursor:pointer;text-decoration:none}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--tb-wrong)}.dot.ok{background:var(--tb-accent)}
.adm-main{flex:1;padding:28px;max-width:1180px;margin:0 auto;width:100%;box-sizing:border-box}
.adm-main header h1{margin:0;font-size:28px}.adm-main header p{color:var(--tb-muted);margin:4px 0 20px}
.adm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:12px;margin-bottom:16px}
.adm-card{background:var(--tb-surface);border:1px solid var(--tb-line);border-radius:14px;padding:18px}.adm-card span{color:var(--tb-muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em}.adm-card b{display:block;font-size:24px;margin:6px 0 2px}.adm-card small{color:var(--tb-muted)}
.adm-panel{background:var(--tb-surface);border:1px solid var(--tb-line);border-radius:14px;padding:22px;margin-bottom:16px}.adm-panel h2{margin:0 0 14px;font-size:18px}
.adm-scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;color:var(--tb-muted);font-size:12px;text-transform:uppercase;padding:10px 8px;border-bottom:2px solid var(--tb-line)}td{padding:10px 8px;border-bottom:1px solid var(--tb-wash);vertical-align:top}td small{display:block;color:var(--tb-muted)}td.msg{max-width:380px;color:var(--tb-muted);word-break:break-word}
.pill{display:inline-block;background:var(--tb-highlight-wash);color:var(--tb-highlight);border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600;margin:2px}
.adm-row{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.adm-row.left{justify-content:flex-start}
.adm-row form{display:flex;gap:8px}input,select{padding:11px 12px;border:1px solid var(--tb-line-strong);border-radius:12px;font-size:14px;background:var(--tb-surface);color:var(--tb-ink)}
.adm-btn{background:var(--tb-surface);border:1px solid var(--tb-line-strong);color:var(--tb-ink);border-radius:12px;padding:11px 16px;font-weight:700;cursor:pointer;text-decoration:none;display:inline-block}
.adm-btn.primary{background:#175c36;border-color:#175c36;color:#ffffff}.adm-btn.wide{width:100%}
.adm-muted{color:var(--tb-muted);font-size:14px}.adm-err{color:var(--tb-wrong)}.adm-notice{background:var(--tb-accent-wash);border:1px solid var(--tb-accent);padding:12px 16px;border-radius:14px;margin-bottom:16px}
.adm-form label{display:grid;gap:6px;margin:14px 0;font-weight:600;font-size:14px}.adm-result{white-space:pre-wrap;background:var(--tb-wash);border-radius:12px;padding:14px}
.bar-row{display:grid;grid-template-columns:92px 1fr 70px;gap:12px;align-items:center;margin:8px 0;font-size:13px}.bar{background:var(--tb-line);border-radius:999px;height:14px;overflow:hidden}.bar i{display:block;height:100%;background:var(--tb-highlight)}
.book-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}.book-grid div{background:var(--tb-wash);border:1px solid var(--tb-line);border-radius:14px;padding:12px}.book-grid small{display:block;color:var(--tb-muted);margin-top:3px}
.adm-login{min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--tb-wash);padding:16px;font-family:system-ui}
.adm-login-card{background:var(--tb-surface);padding:36px;border-radius:18px;max-width:380px;width:100%;text-align:center;display:grid;gap:12px;justify-items:center}
.adm-login-card h1{margin:0}.adm-login-card p{color:var(--tb-muted);margin:0}.adm-login-card input{width:100%;box-sizing:border-box;text-align:center}
.adm-center{padding:40px;font-family:system-ui}
@media(max-width:820px){.adm{flex-direction:column}.adm-side{width:100%;flex:none;height:auto;position:static}.adm-side nav{grid-template-columns:repeat(auto-fit,minmax(120px,1fr))}.adm-side-foot{grid-template-columns:1fr 1fr 1fr}.adm-main{padding:18px}}
`;
