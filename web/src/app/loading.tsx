import { Logo } from "@/components/Logo";

export default function Loading() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}>
      <Logo size={72} />
      <div aria-label="Loading" style={{ width: 36, height: 36, borderRadius: "50%", border: "4px solid #e5e7eb", borderTopColor: "#2563EB", animation: "tb-spin 0.8s linear infinite" }} />
      <div style={{ fontSize: 14, color: "#6b7280" }}>লোড হচ্ছে... / Loading...</div>
      <style>{`@keyframes tb-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
