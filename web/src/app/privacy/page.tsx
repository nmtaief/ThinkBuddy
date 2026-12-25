import Link from "next/link";
export default function Page() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "48px 20px", lineHeight: 1.7 }}>
      <h1>Privacy Policy</h1>
      <p>ThinkBuddy stores your account, study plan, quiz attempts and progress so your routine, revision and parent view work. We do not sell student data. Study content is from NCTB textbooks and openly licensed question banks with attribution. Parents can view the linked student progress with the same account. To delete your account and data, contact the ThinkBuddy team from your registered email.</p>
      <p><Link href="/">← ThinkBuddy home</Link></p>
    </main>
  );
}
