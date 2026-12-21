export default function Loading() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}>
      <div style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: "#2563EB", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 800 }}>T</div>
      <div style={{ fontWeight: 800, fontSize: 20 }}>ThinkBuddy</div>
      <div aria-label="Loading" style={{ width: 36, height: 36, borderRadius: "50%", border: "4px solid #e5e7eb", borderTopColor: "#2563EB", animation: "tb-spin 0.8s linear infinite" }} />
      <div style={{ fontSize: 14, color: "#6b7280" }}>লোড হচ্ছে... / Loading...</div>
      <style>{`@keyframes tb-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
