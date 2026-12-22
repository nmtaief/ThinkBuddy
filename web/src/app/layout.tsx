import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ThinkBuddy – স্মার্ট শিখন ও অভিভাবক সঙ্গী (Smart Learning Companion)",
  description:
    "জাতীয় শিক্ষাক্রম অনুযায়ী শ্রেণি ৬ থেকে ১২শ শ্রেণির শিক্ষার্থীদের জন্য বুদ্ধিমান রুটিন, প্র্যাকটিস কুইজ ও এআই পাঠ্যবই সহায়ক।",
  applicationName: "ThinkBuddy",
  manifest: "/manifest.json",
  icons: {
    icon: "/favicon.ico",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#ffffff" }, { media: "(prefers-color-scheme: dark)", color: "#121211" }],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn" data-theme="light" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.json" />
        {/* Light is the default; only an explicit saved choice enables dark. */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(!localStorage.getItem('tb_theme_v2')){localStorage.setItem('tb_theme_v2','1');localStorage.setItem('tb_theme','light');}var t=localStorage.getItem('tb_theme');t=t==='dark'?'dark':'light';document.documentElement.setAttribute('data-theme',t);document.documentElement.classList.toggle('dark',t==='dark');document.documentElement.style.colorScheme=t;}catch(e){document.documentElement.setAttribute('data-theme','light');}" }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
