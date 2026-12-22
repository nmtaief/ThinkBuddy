import { Logo } from "@/components/Logo";

export default function Loading() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, backgroundColor: "var(--tb-bg, #ffffff)", color: "var(--tb-ink, #161613)" }}>
      <Logo size={72} />
      <div aria-label="Loading" style={{ width: 36, height: 36, borderRadius: "50%", border: "4px solid var(--tb-line, #e3e3dd)", borderTopColor: "var(--tb-highlight, #2456d6)", animation: "tb-spin 0.8s linear infinite" }} />
      <div style={{ fontSize: 14, color: "var(--tb-muted, #66665f)" }}>লোড হচ্ছে... / Loading...</div>
      <style>{`@keyframes tb-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
