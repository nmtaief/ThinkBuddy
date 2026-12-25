import Link from "next/link";
export default function NotFound() {
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "64px 20px", textAlign: "center", lineHeight: 1.7 }}>
      <h1>404 — Page not found</h1>
      <p>এই পৃষ্ঠাটি পাওয়া যায়নি।</p>
      <p><Link href="/">← ThinkBuddy home</Link></p>
    </main>
  );
}
