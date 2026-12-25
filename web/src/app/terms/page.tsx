import Link from "next/link";
export default function Page() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "48px 20px", lineHeight: 1.7 }}>
      <h1>Terms of Use</h1>
      <p>ThinkBuddy is a study companion for NCTB students. Use it for your own learning. AI answers can make mistakes — always check important answers against your textbook. Demo accounts contain sample data. Do not share your password.</p>
      <p><Link href="/">← ThinkBuddy home</Link></p>
    </main>
  );
}
