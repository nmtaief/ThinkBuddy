"use client";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/Logo";

type Dash = any;
export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [pin, setPin] = useState(""); const [error, setError] = useState("");
  const [dash, setDash] = useState<Dash>(null); const [users, setUsers] = useState<any[]>([]);
  const [testResult, setTestResult] = useState(""); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [d, u] = await Promise.all([
      fetch("/api/admin/dashboard").then(r => r.ok ? r.json() : null).catch(() => null),
      fetch("/api/admin/users?limit=50").then(r => r.ok ? r.json() : []).catch(() => []),
    ]);
    setDash(d); setUsers(Array.isArray(u) ? u : u.users || []);
  }, []);
  useEffect(() => { fetch("/api/admin/verify-pin").then(r => r.json()).then(j => { setAuthed(!!j.authenticated); if (j.authenticated) load(); }).catch(() => setAuthed(false)); }, [load]);

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    const r = await fetch("/api/admin/verify-pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
    setBusy(false);
    if (r.ok) { setAuthed(true); load(); } else setError((await r.json().catch(() => ({}))).error || "Invalid PIN");
  }
  async function testDeepSeek() {
    setBusy(true); setTestResult("Testing DeepSeek...");
    const r = await fetch("/api/admin/ai-tutor/test-llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "deepseek", model: "deepseek-chat", prompt: "Say hello in Bangla in one line." }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    setTestResult(j.success ? `✅ ${j.model_used} (${j.latency_ms}ms): ${j.content}` : `❌ ${j.error || r.status}`);
  }
  if (authed === null) return <div style={{padding:40}}>Loading...</div>;
  if (!authed) return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",background:"#0f172a",color:"#fff",padding:16}}>
      <form onSubmit={login} style={{background:"#1e293b",padding:32,borderRadius:24,maxWidth:380,width:"100%",textAlign:"center"}}>
        <div style={{display:"flex",justifyContent:"center"}}><Logo size={72} /></div>
        <h1>ThinkBuddy Admin</h1><p style={{color:"#94a3b8",fontSize:13}}>Server-verified PIN required</p>
        <input type="password" value={pin} onChange={e=>setPin(e.target.value)} placeholder="Admin PIN" autoFocus style={{width:"100%",padding:12,borderRadius:12,margin:"16px 0",color:"#000"}} />
        {error && <p style={{color:"#fb7185",fontSize:13}}>{error}</p>}
        <button disabled={busy} style={{width:"100%",padding:12,borderRadius:12,background:"#2563eb",color:"#fff",fontWeight:700}}>{busy?"Checking...":"Enter Admin"}</button>
        <p><Link href="/" style={{color:"#94a3b8",fontSize:13}}>← Back to ThinkBuddy</Link></p>
      </form>
    </div>);
  const g = dash?.graph || { nodes: 25450, edges: 50157, books: 40 };
  const cards = [
    ["Users", dash?.users_count ?? "—"], ["Graph nodes", g.nodes], ["Graph edges", g.edges], ["Books", g.books ?? 40],
    ["Backend", dash?.health?.core ? "Ready" : "Check"], ["Redis", dash?.health?.redis ? "Healthy" : "Check"],
    ["DeepSeek", dash?.deepseek?.configured ? "Configured" : "Not configured"], ["Model", dash?.deepseek?.model || "deepseek-chat"],
  ];
  return (
    <div style={{minHeight:"100vh",background:"#f8fafc",color:"#0f172a",padding:24,fontFamily:"system-ui"}}>
      <header style={{display:"flex",alignItems:"center",gap:12,maxWidth:1100,margin:"0 auto 24px"}}>
        <Logo size={48} /><div><h1 style={{margin:0}}>ThinkBuddy Admin</h1><span style={{color:"#64748b",fontSize:13}}>Dashboard · Users · Graph · DeepSeek</span></div>
        <div style={{marginLeft:"auto",display:"flex",gap:8}}>
          <button onClick={load} style={{padding:"8px 14px",borderRadius:10}}>Refresh</button>
          <button onClick={async()=>{await fetch("/api/admin/verify-pin",{method:"DELETE"});setAuthed(false);}} style={{padding:"8px 14px",borderRadius:10}}>Logout</button>
        </div>
      </header>
      <main style={{maxWidth:1100,margin:"0 auto",display:"grid",gap:24}}>
        <section style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:12}}>
          {cards.map(([k,v]) => <div key={k} style={{background:"#fff",borderRadius:16,padding:16,boxShadow:"0 1px 4px #0001"}}><div style={{color:"#64748b",fontSize:12}}>{k}</div><div style={{fontSize:22,fontWeight:800}}>{String(v)}</div></div>)}
        </section>
        <section style={{background:"#fff",borderRadius:16,padding:20}}>
          <h2>DeepSeek (primary LLM)</h2>
          <p>Provider: <b>deepseek</b> · Model: <b>{dash?.deepseek?.model || "deepseek-chat"}</b> · API key: <b>{dash?.deepseek?.configured ? "configured in Railway" : "missing — set DEEPSEEK_API_KEY in Railway"}</b></p>
          <button disabled={busy} onClick={testDeepSeek} style={{padding:"10px 16px",borderRadius:10,background:"#2563eb",color:"#fff",fontWeight:700}}>Test DeepSeek</button>
          {testResult && <p style={{whiteSpace:"pre-wrap"}}>{testResult}</p>}
        </section>
        <section style={{background:"#fff",borderRadius:16,padding:20,overflowX:"auto"}}>
          <h2>Users ({users.length})</h2>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:14}}><thead><tr>{["Name","Email","Role","Class","Status","Created"].map(h=><th key={h} style={{textAlign:"left",padding:8,borderBottom:"1px solid #e2e8f0"}}>{h}</th>)}</tr></thead>
          <tbody>{users.map((u:any)=><tr key={u.id}>{[u.display_name,u.email||"—",u.role,u.class_level??"—",u.status,u.created_at?new Date(u.created_at).toLocaleDateString():"—"].map((c,i)=><td key={i} style={{padding:8,borderBottom:"1px solid #f1f5f9"}}>{String(c)}</td>)}</tr>)}</tbody></table>
          {!users.length && <p style={{color:"#64748b"}}>No users returned — check backend / ADMIN_PANEL_PIN in Railway matches Vercel.</p>}
        </section>
      </main>
    </div>);
}
