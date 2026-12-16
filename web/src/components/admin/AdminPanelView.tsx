"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Language } from "@/lib/i18n";
import { getCsrfToken } from "@/lib/api-client";

interface AdminPanelViewProps {
  lang: Language;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function fmtDate(value: unknown): string {
  return value ? String(value).slice(0, 10) : "—";
}

function primitiveEntries(record: Record<string, unknown>): [string, string][] {
  return Object.entries(record)
    .filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v))
    .slice(0, 14)
    .map(([k, v]) => [k, v === null ? "—" : String(v)]);
}

async function adminFetch(path: string, init?: RequestInit): Promise<unknown> {
  const method = (init?.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && getCsrfToken()) {
    headers["x-csrf-token"] = getCsrfToken() as string;
  }
  const res = await fetch(path, { ...init, headers });
  const text = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) {
    const rec = asRecord(data);
    const errRec = asRecord(rec.error);
    throw new Error(
      (errRec.message as string) || (rec.message as string) || text || `Request failed (${res.status})`
    );
  }
  return data;
}

function SectionCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
      <h3 className="text-sm font-black text-slate-900 dark:text-white">{title}</h3>
      {children}
    </section>
  );
}

function KvTable({ record }: { record: Record<string, unknown> }) {
  const entries = primitiveEntries(record);
  if (entries.length === 0) return <p className="text-xs text-slate-500">—</p>;
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[10px] uppercase tracking-wide text-slate-500">{k}</dt>
          <dd className="text-xs font-bold text-slate-800 dark:text-slate-100 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({ lang }) => {
  const isBn = lang === "bn";
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<Record<string, unknown>>({});
  const [overview, setOverview] = useState<Record<string, unknown>>({});
  const [plannerStatus, setPlannerStatus] = useState<Record<string, unknown>>({});
  const [students, setStudents] = useState<Record<string, unknown>[]>([]);
  const [policies, setPolicies] = useState<Record<string, unknown>[]>([]);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [driveStatus, setDriveStatus] = useState<Record<string, unknown> | null>(null);
  const [driveMsg, setDriveMsg] = useState<string | null>(null);
  const [isDriveBusy, setIsDriveBusy] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [adminUsers, setAdminUsers] = useState<Record<string, unknown>[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState("all");
  const [selectedUser, setSelectedUser] = useState<Record<string, unknown> | null>(null);
  const [userActivity, setUserActivity] = useState<Record<string, unknown> | null>(null);
  const [isLoadingActivity, setIsLoadingActivity] = useState(false);
  const [issues, setIssues] = useState<Record<string, unknown> | null>(null);

  const [provider, setProvider] = useState("openrouter");
  const [apiBase, setApiBase] = useState("");
  const [primaryModel, setPrimaryModel] = useState("openrouter/free");
  const [fallbackModel, setFallbackModel] = useState("");
  const [temperature, setTemperature] = useState("0.3");
  const [embeddingProvider, setEmbeddingProvider] = useState("bge-m3");
  const [embeddingModel, setEmbeddingModel] = useState("BAAI/bge-m3");
  const [confidence, setConfidence] = useState("0.7");
  const [maxChunks, setMaxChunks] = useState("5");
  const [isEnabled, setIsEnabled] = useState(true);
  const [newApiKey, setNewApiKey] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);

  const loadAll = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [
        configRes,
        statsRes,
        overviewRes,
        statusRes,
        studentsRes,
        policiesRes,
        driveRes,
        usersRes,
        issuesRes,
      ] = await Promise.allSettled([
        adminFetch("/api/proxy/admin/ai-tutor/config"),
        adminFetch("/api/proxy/admin/ai-tutor/stats"),
        adminFetch("/api/proxy/admin/analytics/overview"),
        adminFetch("/api/proxy/admin/ai-planner/status"),
        adminFetch("/api/proxy/admin/analytics/students?limit=50"),
        adminFetch("/api/proxy/admin/policies"),
        adminFetch("/api/proxy/admin/drive/status"),
        adminFetch("/api/proxy/admin/users?limit=200"),
        adminFetch("/api/proxy/admin/issues"),
      ]);
      if (configRes.status === "fulfilled") {
        const c = asRecord(configRes.value);
        setProvider(String(c.llm_provider || "openrouter"));
        setApiBase(String(c.api_base || ""));
        setPrimaryModel(String(c.primary_model || "openrouter/free"));
        setFallbackModel(String(c.fallback_model || ""));
        setTemperature(String(c.temperature ?? 0.3));
        setEmbeddingProvider(String(c.embedding_provider || "bge-m3"));
        setEmbeddingModel(String(c.embedding_model || "BAAI/bge-m3"));
        setConfidence(String(c.confidence_threshold ?? 0.7));
        setMaxChunks(String(c.max_chunks ?? 5));
        setIsEnabled(Boolean(c.is_enabled));
        setHasApiKey(Boolean(c.has_api_key));
      }
      if (statsRes.status === "fulfilled") setStats(asRecord(statsRes.value));
      if (overviewRes.status === "fulfilled") setOverview(asRecord(overviewRes.value));
      if (statusRes.status === "fulfilled") setPlannerStatus(asRecord(statusRes.value));
      if (studentsRes.status === "fulfilled") setStudents(asArray(studentsRes.value));
      if (policiesRes.status === "fulfilled") setPolicies(asArray(policiesRes.value));
      if (driveRes.status === "fulfilled") setDriveStatus(asRecord(driveRes.value));
      if (usersRes.status === "fulfilled") setAdminUsers(asArray(usersRes.value));
      if (issuesRes.status === "fulfilled") setIssues(asRecord(issuesRes.value));
      const firstFailure = [configRes, statsRes, overviewRes, statusRes].find(
        (r) => r.status === "rejected"
      );
      if (firstFailure?.status === "rejected") {
        const msg =
          firstFailure.reason instanceof Error
            ? firstFailure.reason.message
            : "Failed to load admin data.";
        setErrorMsg(
          msg.includes("Admin access required")
            ? `${msg} — ${
                isBn
                  ? "সঠিক অ্যাডমিন PIN দিয়ে আবার প্রবেশ করুন অথবা অ্যাডমিন ইমেইল দিয়ে লগইন করুন।"
                  : "Please re-enter the admin PIN or log in with an allowlisted admin email."
              }`
            : msg
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load admin data.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Returning from Google Drive consent lands here with ?drive=<result>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const drive = params.get("drive");
    if (!drive) return;
    if (drive === "connected") {
      setActionMsg(isBn ? "Google Drive সংযুক্ত হয়েছে।" : "Google Drive connected.");
    } else if (drive === "not_configured") {
      setErrorMsg(
        isBn
          ? "Drive এখনো সার্ভারে কনফিগার করা হয়নি (GOOGLE_CLIENT_ID/SECRET দরকার)।"
          : "Drive is not configured on the server yet (GOOGLE_CLIENT_ID/SECRET needed)."
      );
    } else {
      setErrorMsg(
        isBn
          ? "Drive সংযোগ ব্যর্থ হয়েছে। Google-এর consent screen-এ তোমার ইমেইল Test user হিসেবে যোগ আছে কিনা দেখো (Google Cloud Console → OAuth consent screen → Audience → Test users), তারপর আবার চেষ্টা করো।"
          : "Drive connection failed. Make sure your email is added as a Test user in Google Cloud Console (OAuth consent screen → Audience → Test users), then try again."
      );
    }
    params.delete("drive");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [isBn]);

  const handleDriveConnect = async () => {
    setIsDriveBusy(true);
    setDriveMsg(null);
    setErrorMsg(null);
    try {
      const data = asRecord(
        await adminFetch(
          `/api/proxy/admin/drive/connect?return_to=${encodeURIComponent(window.location.origin)}`
        )
      );
      const authUrl = data.auth_url as string | null;
      if (authUrl) {
        window.location.href = authUrl;
        return;
      }
      setDriveMsg(String(data.message || "Drive connect is not configured on the server yet."));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Drive connect failed.");
    } finally {
      setIsDriveBusy(false);
    }
  };

  const handleDriveDisconnect = async () => {
    setIsDriveBusy(true);
    setDriveMsg(null);
    setErrorMsg(null);
    try {
      await adminFetch("/api/proxy/admin/drive", { method: "DELETE" });
      setActionMsg(isBn ? "Google Drive সংযোগ বিচ্ছিন্ন করা হয়েছে।" : "Google Drive disconnected.");
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Disconnect failed.");
    } finally {
      setIsDriveBusy(false);
    }
  };

  const handleDriveExport = async (studentId: string) => {
    setExportingId(studentId);
    setDriveMsg(null);
    setErrorMsg(null);
    try {
      const data = asRecord(
        await adminFetch("/api/proxy/admin/drive/export", {
          method: "POST",
          body: JSON.stringify({ student_id: studentId }),
        })
      );
      const link = data.web_view_link as string | null;
      setDriveMsg(
        link
          ? `${isBn ? "Drive-এ আপলোড হয়েছে" : "Uploaded to Drive"}: ${link}`
          : `${isBn ? "Drive-এ আপলোড হয়েছে" : "Uploaded to Drive"} (${String(data.name || "")})`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Drive export failed.");
    } finally {
      setExportingId(null);
    }
  };

  const handleSaveConfig = async () => {
    setIsSaving(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      await adminFetch("/api/proxy/admin/ai-tutor/config", {
        method: "PUT",
        body: JSON.stringify({
          llm_provider: provider,
          api_key: newApiKey || undefined,
          api_base: apiBase || undefined,
          primary_model: primaryModel,
          fallback_model: fallbackModel || undefined,
          temperature: parseFloat(temperature),
          embedding_provider: embeddingProvider,
          embedding_model: embeddingModel,
          confidence_threshold: parseFloat(confidence),
          max_chunks: parseInt(maxChunks, 10),
          is_enabled: isEnabled,
        }),
      });
      setNewApiKey("");
      setActionMsg(isBn ? "AI সেটিংস সংরক্ষণ করা হয়েছে।" : "AI settings saved.");
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestLlm = async () => {
    setTestResult(null);
    setErrorMsg(null);
    try {
      const data = asRecord(
        await adminFetch("/api/proxy/admin/ai-tutor/test-llm", {
          method: "POST",
          body: JSON.stringify({ prompt: "Say hello in one sentence." }),
        })
      );
      setTestResult(
        `${data.success ? "OK" : "FAIL"} · ${String(data.model_used || "")} · ${String(
          data.latency_ms ?? ""
        )}ms — ${String(data.content || data.error || "")}`
      );
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : "Test failed.");
    }
  };

  const handleWeeklyReview = async () => {
    setIsSaving(true);
    setActionMsg(null);
    setErrorMsg(null);
    try {
      const data = asRecord(
        await adminFetch("/api/proxy/admin/planner/weekly-review", {
          method: "POST",
          body: JSON.stringify({}),
        })
      );
      const results = Array.isArray(data.results) ? data.results : [];
      const applied = results.filter(
        (r) => asRecord(r).applied === true
      ).length;
      setActionMsg(
        isBn
          ? `সাপ্তাহিক পর্যালোচনা সম্পন্ন: ${String(data.reviewed ?? results.length)} জন শিক্ষার্থী যাচাই করা হয়েছে, ${applied} জনের রুটিন আপডেট হয়েছে।`
          : `Weekly review complete: ${String(data.reviewed ?? results.length)} student(s) reviewed, ${applied} routine(s) updated.`
      );
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Weekly review failed.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetCircuit = async () => {
    setActionMsg(null);
    setErrorMsg(null);
    try {
      await adminFetch("/api/proxy/admin/ai-planner/circuit-breaker/reset", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setActionMsg(isBn ? "সার্কিট ব্রেকার রিসেট করা হয়েছে।" : "Circuit breaker reset.");
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Reset failed.");
    }
  };

  const handleSelectUser = async (userId: string) => {
    setIsLoadingActivity(true);
    setErrorMsg(null);
    try {
      const [detail, activity] = await Promise.all([
        adminFetch(`/api/proxy/admin/users/${userId}`),
        adminFetch(`/api/proxy/admin/users/${userId}/activity`),
      ]);
      setSelectedUser(asRecord(detail));
      setUserActivity(asRecord(activity));
    } catch (err) {
      setSelectedUser(null);
      setUserActivity(null);
      setErrorMsg(err instanceof Error ? err.message : "Failed to load user activity.");
    } finally {
      setIsLoadingActivity(false);
    }
  };

  const filteredUsers = adminUsers.filter((u) => {
    if (userRoleFilter !== "all" && String(u.role) !== userRoleFilter) return false;
    if (!userSearch.trim()) return true;
    const hay = `${String(u.display_name || "")} ${String(u.email || "")} ${String(u.phone || "")}`.toLowerCase();
    return hay.includes(userSearch.trim().toLowerCase());
  });

  const inputCls =
    "w-full p-2.5 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-slate-900 dark:text-white";
  const labelCls = "text-[10px] font-bold uppercase tracking-wide text-slate-500";

  return (
    <div className="w-full max-w-5xl mx-auto p-2 sm:p-4 md:p-6 space-y-6">
      <h2 className="text-xl font-black text-slate-900 dark:text-white">
        {isBn ? "অ্যাডমিন প্যানেল" : "Admin Panel"}
      </h2>
      {errorMsg && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {errorMsg}
        </p>
      )}
      {actionMsg && (
        <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
          {actionMsg}
        </p>
      )}

      <SectionCard title={isBn ? "সিস্টেম ওভারভিউ" : "System Overview"}>
        <KvTable record={stats} />
      </SectionCard>

      <SectionCard title={isBn ? "সিস্টেম সমস্যা / মনোযোগ" : "Platform Issues & Attention"}>
        {issues === null ? (
          <p className="text-xs text-slate-500">—</p>
        ) : (
          <>
            <KvTable
              record={{
                total_users: issues.total_users,
                active_users: issues.active_users,
                inactive_users: issues.inactive_users,
                students_without_onboarding: issues.students_without_onboarding,
                pending_deletions: issues.pending_deletions,
                soft_deleted_users: issues.soft_deleted_users,
                admins_count: issues.admins_count,
                drive_connections_count: issues.drive_connections_count,
              }}
            />
            {asArray(issues.attention_items as unknown[]).length === 0 &&
            Array.isArray(issues.attention_items) &&
            issues.attention_items.length === 0 ? (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
                ✓ {isBn ? "কোনো সমস্যা নেই — সব ঠিক আছে।" : "No issues — everything looks healthy."}
              </p>
            ) : (
              <ul className="space-y-1">
                {(Array.isArray(issues.attention_items) ? issues.attention_items : []).map(
                  (item: unknown, i: number) => (
                    <li key={i} className="text-xs text-amber-700 dark:text-amber-300">
                      ⚠ {String(item)}
                    </li>
                  )
                )}
              </ul>
            )}
          </>
        )}
      </SectionCard>

      <SectionCard title={isBn ? "Google Drive (ডেটা সংরক্ষণ)" : "Google Drive (Data Storage)"}>
        {driveStatus === null ? (
          <p className="text-xs text-slate-500">—</p>
        ) : Boolean(driveStatus.configured) ? (
          Boolean(driveStatus.connected) ? (
            <div className="space-y-3">
              <p className="text-xs text-slate-700 dark:text-slate-300">
                {isBn ? "সংযুক্ত অ্যাকাউন্ট" : "Connected account"}:{" "}
                <span className="font-bold">{String(driveStatus.google_email || "—")}</span>
              </p>
              <p className="text-xs text-slate-500">
                {isBn
                  ? "এক্সপোর্ট ফাইলগুলো তোমার Drive-এর “ThinkBuddy” ফোল্ডারে যাবে।"
                  : "Exports are uploaded to the “ThinkBuddy” folder in your Drive."}
              </p>
              <button
                type="button"
                onClick={handleDriveDisconnect}
                disabled={isDriveBusy}
                className="px-5 py-2.5 rounded-xl border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 text-xs font-bold disabled:opacity-60"
              >
                {isBn ? "Drive বিচ্ছিন্ন করো" : "Disconnect Drive"}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">
                {isBn
                  ? "তোমার Google Drive সংযুক্ত করো — শিক্ষার্থীর প্রোফাইল ও শক্তি/দুর্বলতা রিপোর্ট সেখানে JSON হিসেবে সংরক্ষণ করা যাবে।"
                  : "Connect your Google Drive — student profiles and strength/weakness reports can be stored there as JSON files."}
              </p>
              <button
                type="button"
                onClick={handleDriveConnect}
                disabled={isDriveBusy}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-60"
              >
                {isDriveBusy ? "..." : isBn ? "Google Drive সংযুক্ত করো" : "Connect Google Drive"}
              </button>
              <p className="text-[11px] text-slate-500">
                {isBn
                  ? "Google যদি “app is being tested / blocked” দেখায়: Google Cloud Console (project: thinkbuddy-517705) → APIs & Services → OAuth consent screen → Audience → Test users-এ তোমার Google ইমেইল যোগ করো, এবং Library থেকে Google Drive API Enable করো।"
                  : "If Google shows “app is being tested / blocked”: in Google Cloud Console (project: thinkbuddy-517705) go to APIs & Services → OAuth consent screen → Audience → Test users and add your Google email; also enable the Google Drive API under Library."}
              </p>
            </div>
          )
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-amber-600 dark:text-amber-400 font-bold">
              {isBn ? "Drive এখনো কনফিগার করা হয়নি" : "Drive is not configured yet"}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {isBn
                ? "Google Cloud Console-এ একটি OAuth Web client বানিয়ে redirect URI যোগ করো, তারপর Render core সার্ভিসে GOOGLE_CLIENT_ID ও GOOGLE_CLIENT_SECRET সেট করো।"
                : "Create an OAuth Web client in Google Cloud Console, register the redirect URI below, then set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the Render core service."}
            </p>
            <p className="text-[11px] font-mono break-all text-slate-500">
              {String(driveStatus.redirect_uri || "")}
            </p>
          </div>
        )}
        {driveMsg && (
          <p className="text-xs text-slate-600 dark:text-slate-300 break-words">{driveMsg}</p>
        )}
      </SectionCard>

      <SectionCard title={isBn ? "ব্যবহারকারী তালিকা" : "User List"}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            placeholder={isBn ? "নাম, ইমেইল বা ফোন খুঁজুন…" : "Search name, email or phone…"}
            className={inputCls}
          />
          <select value={userRoleFilter} onChange={(e) => setUserRoleFilter(e.target.value)} className={inputCls}>
            <option value="all">{isBn ? "সব ভূমিকা" : "All roles"}</option>
            <option value="student">{isBn ? "শিক্ষার্থী" : "Student"}</option>
            <option value="parent">{isBn ? "অভিভাবক" : "Parent"}</option>
            <option value="admin">{isBn ? "অ্যাডমিন" : "Admin"}</option>
          </select>
        </div>
        {filteredUsers.length === 0 ? (
          <p className="text-xs text-slate-500">—</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-1 pr-3 font-bold">{isBn ? "নাম" : "Name"}</th>
                  <th className="py-1 pr-3 font-bold">Email</th>
                  <th className="py-1 pr-3 font-bold">Role</th>
                  <th className="py-1 pr-3 font-bold">Status</th>
                  <th className="py-1 pr-3 font-bold">{isBn ? "শ্রেণি / স্কুল" : "Class / School"}</th>
                  <th className="py-1 pr-3 font-bold">{isBn ? "যোগদান" : "Joined"}</th>
                  <th className="py-1 pr-3 font-bold">{isBn ? "অ্যাকশন" : "Actions"}</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.slice(0, 100).map((u, i) => (
                  <tr key={i} className="border-t border-slate-200 dark:border-slate-800">
                    <td className="py-1.5 pr-3 font-bold max-w-[160px] truncate">
                      {String(u.display_name || "—")}
                    </td>
                    <td className="py-1.5 pr-3 max-w-[180px] truncate">{String(u.email || "—")}</td>
                    <td className="py-1.5 pr-3">
                      <span className="px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-bold">
                        {String(u.role || "—")}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3">{String(u.status || "—")}</td>
                    <td className="py-1.5 pr-3 max-w-[160px] truncate">
                      {u.class_level ? `${String(u.class_level)}` : "—"}
                      {u.school ? ` · ${String(u.school)}` : ""}
                    </td>
                    <td className="py-1.5 pr-3">{fmtDate(u.created_at)}</td>
                    <td className="py-1.5 pr-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectUser(String(u.id))}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold"
                        >
                          {isBn ? "কার্যকলাপ" : "Activity"}
                        </button>
                        {String(u.role) === "student" && (
                          <button
                            type="button"
                            disabled={exportingId !== null}
                            onClick={() => handleDriveExport(String(u.id))}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold disabled:opacity-60"
                          >
                            {exportingId === String(u.id)
                              ? "..."
                              : isBn
                                ? "Drive-এ পাঠাও"
                                : "Send to Drive"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          {isBn
            ? `মোট ${filteredUsers.length} জন ব্যবহারকারী দেখানো হচ্ছে (সাম্প্রতিক ২০০ জনের মধ্যে)।`
            : `Showing ${filteredUsers.length} user(s) (from the most recent 200).`}
        </p>
      </SectionCard>

      {(selectedUser || isLoadingActivity) && (
        <SectionCard
          title={
            selectedUser
              ? `${isBn ? "ব্যবহারকারীর কার্যকলাপ" : "User Activity"}: ${String(selectedUser.display_name || "")} (${String(selectedUser.email || "")})`
              : isBn
                ? "ব্যবহারকারীর কার্যকলাপ"
                : "User Activity"
          }
        >
          {isLoadingActivity ? (
            <p className="text-xs text-slate-500">...</p>
          ) : (
            selectedUser && (
              <div className="space-y-4">
                <KvTable
                  record={{
                    role: selectedUser.role,
                    status: selectedUser.status,
                    class_level: selectedUser.class_level,
                    school: selectedUser.school,
                    age: selectedUser.age,
                    religion: selectedUser.religion,
                    onboarding_completed: selectedUser.onboarding_completed,
                    chat_sessions_count: selectedUser.chat_sessions_count,
                    chat_messages_count: selectedUser.chat_messages_count,
                    quiz_attempts_count: selectedUser.quiz_attempts_count,
                    learning_signals_count: selectedUser.learning_signals_count,
                    has_insight_snapshot: selectedUser.has_insight_snapshot,
                    drive_connected: selectedUser.drive_connected,
                    joined: fmtDate(selectedUser.created_at),
                  }}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <p className="font-bold text-slate-700 dark:text-slate-300">
                      {isBn ? "লার্নিং সিগন্যাল (সাম্প্রতিক)" : "Recent learning signals"}
                    </p>
                    {asArray(userActivity?.learning_signals).length === 0 ? (
                      <p className="text-slate-500">—</p>
                    ) : (
                      asArray(userActivity?.learning_signals).map((s, i) => (
                        <p key={i} className="text-slate-600 dark:text-slate-300">
                          {String(s.source || "")}
                          {s.concept_id ? ` · ${String(s.concept_id)}` : ""} · {fmtDate(s.at)}
                        </p>
                      ))
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="font-bold text-slate-700 dark:text-slate-300">
                      {isBn ? "অডিট লগ (সাম্প্রতিক অ্যাকশন)" : "Recent audit actions"}
                    </p>
                    {asArray(userActivity?.audit_logs).length === 0 ? (
                      <p className="text-slate-500">—</p>
                    ) : (
                      asArray(userActivity?.audit_logs).map((a, i) => (
                        <p key={i} className="text-slate-600 dark:text-slate-300 break-words">
                          {String(a.action || "")} → {String(a.target_type || "")} · {fmtDate(a.at)}
                        </p>
                      ))
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="font-bold text-slate-700 dark:text-slate-300">
                      {isBn ? "চ্যাট সেশন" : "Chat sessions"}
                    </p>
                    {asArray(userActivity?.chat_sessions).length === 0 ? (
                      <p className="text-slate-500">—</p>
                    ) : (
                      asArray(userActivity?.chat_sessions).map((c, i) => (
                        <p key={i} className="text-slate-600 dark:text-slate-300 break-words">
                          {String(c.title || "")}
                          {c.subject ? ` (${String(c.subject)})` : ""} · {fmtDate(c.created_at)}
                        </p>
                      ))
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="font-bold text-slate-700 dark:text-slate-300">
                      {isBn ? "কুইজ প্রচেষ্টা" : "Quiz attempts"}
                    </p>
                    {asArray(userActivity?.quiz_attempts).length === 0 ? (
                      <p className="text-slate-500">—</p>
                    ) : (
                      asArray(userActivity?.quiz_attempts).map((a, i) => (
                        <p key={i} className="text-slate-600 dark:text-slate-300">
                          {String(a.state || "")} · {String(a.mode || "")} ·{" "}
                          {a.score !== null && a.score !== undefined ? String(a.score) : "—"} ·{" "}
                          {fmtDate(a.created_at)}
                        </p>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )
          )}
        </SectionCard>
      )}

      <SectionCard title={isBn ? "দুর্বলতা / শক্তি বিশ্লেষণ" : "Weakness / Strength Analytics"}>
        <KvTable record={overview} />
      </SectionCard>

      <SectionCard title={isBn ? "AI প্রোভাইডার সেটিংস (OpenRouter)" : "AI Provider Settings (OpenRouter)"}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className={labelCls}>Provider</label>
            <select
              value={provider}
              onChange={(e) => {
                const p = e.target.value;
                setProvider(p);
                if (p === "deepseek") {
                  setApiBase("https://api.deepseek.com");
                  setPrimaryModel("deepseek-chat");
                  setFallbackModel("");
                } else if (p === "openrouter") {
                  setApiBase("https://openrouter.ai/api/v1");
                }
              }}
              className={inputCls}
            >
              {["deepseek", "openrouter", "openai", "gemini", "anthropic", "groq", "ollama", "custom"].map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className={labelCls}>API Base</label>
            <input value={apiBase} onChange={(e) => setApiBase(e.target.value)} placeholder="https://openrouter.ai/api/v1" className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Primary Model</label>
            <input value={primaryModel} onChange={(e) => setPrimaryModel(e.target.value)} className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Fallback Model</label>
            <input value={fallbackModel} onChange={(e) => setFallbackModel(e.target.value)} placeholder="openrouter/free" className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Temperature</label>
            <input type="number" step="0.1" min={0} max={2} value={temperature} onChange={(e) => setTemperature(e.target.value)} className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>{isBn ? "নতুন API Key" : "New API Key"}{hasApiKey ? " (configured)" : ""}</label>
            <input type="password" value={newApiKey} onChange={(e) => setNewApiKey(e.target.value)} placeholder="••••••••" className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Embedding Provider</label>
            <select value={embeddingProvider} onChange={(e) => setEmbeddingProvider(e.target.value)} className={inputCls}>
              {["bge-m3", "hosted", "openai", "gemini", "mock"].map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Embedding Model</label>
            <input value={embeddingModel} onChange={(e) => setEmbeddingModel(e.target.value)} className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Confidence Threshold</label>
            <input type="number" step="0.05" min={0} max={1} value={confidence} onChange={(e) => setConfidence(e.target.value)} className={inputCls} />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Max Chunks</label>
            <input type="number" min={1} max={10} value={maxChunks} onChange={(e) => setMaxChunks(e.target.value)} className={inputCls} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} />
          {isBn ? "AI Tutor চালু" : "AI Tutor enabled"}
        </label>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleSaveConfig}
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-60"
          >
            {isSaving ? "..." : isBn ? "সংরক্ষণ করো" : "Save Settings"}
          </button>
          <button
            type="button"
            onClick={handleTestLlm}
            className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold"
          >
            {isBn ? "LLM টেস্ট করো" : "Test LLM"}
          </button>
        </div>
        {testResult && <p className="text-xs text-slate-600 dark:text-slate-300 break-words">{testResult}</p>}
      </SectionCard>

      <SectionCard title={isBn ? "শিক্ষার্থী বিশ্লেষণ" : "Student Analytics"}>
        {students.length === 0 ? (
          <p className="text-xs text-slate-500">—</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-500">
                  {Object.keys(students[0]).slice(0, 6).map((k) => (
                    <th key={k} className="py-1 pr-3 font-bold">{k}</th>
                  ))}
                  <th className="py-1 pr-3 font-bold">Drive</th>
                </tr>
              </thead>
              <tbody>
                {students.slice(0, 20).map((row, i) => (
                  <tr key={i} className="border-t border-slate-200 dark:border-slate-800">
                    {Object.keys(students[0]).slice(0, 6).map((k) => (
                      <td key={k} className="py-1 pr-3 max-w-[180px] truncate">
                        {row[k] === null || row[k] === undefined ? "—" : String(row[k])}
                      </td>
                    ))}
                    <td className="py-1 pr-3">
                      <button
                        type="button"
                        disabled={exportingId !== null || !row.id}
                        onClick={() => handleDriveExport(String(row.id))}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold disabled:opacity-60"
                      >
                        {exportingId === String(row.id)
                          ? "..."
                          : isBn
                            ? "Drive-এ পাঠাও"
                            : "Send to Drive"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard title={isBn ? "প্ল্যান পলিসি" : "Planner Policies"}>
        {policies.length === 0 ? (
          <p className="text-xs text-slate-500">—</p>
        ) : (
          <div className="space-y-1">
            {policies.slice(0, 15).map((p, i) => (
              <div key={i} className="text-xs text-slate-700 dark:text-slate-200 flex flex-wrap gap-x-4">
                <span className="font-bold">{String(p.class_band ?? "")} · {String(p.group ?? "")}</span>
                <span>v{String(p.version ?? "")}</span>
                <span>{String(p.status ?? "")}</span>
                <span>{String(p.min_daily_minutes ?? "")}–{String(p.max_daily_minutes ?? "")} min</span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title={isBn ? "AI প্ল্যানার অবস্থা" : "AI Planner Status"}>
        <KvTable record={plannerStatus} />
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleWeeklyReview}
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-60"
          >
            {isSaving
              ? "..."
              : isBn
                ? "সাপ্তাহিক রুটিন পর্যালোচনা চালাও (AI)"
                : "Run Weekly AI Routine Review"}
          </button>
          <button
            type="button"
            onClick={handleResetCircuit}
            className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold"
          >
            {isBn ? "সার্কিট ব্রেকার রিসেট করো" : "Reset Circuit Breaker"}
          </button>
        </div>
      </SectionCard>
    </div>
  );
};
