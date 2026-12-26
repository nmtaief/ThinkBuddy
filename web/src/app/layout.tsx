import type { Metadata, Viewport } from "next";
import "./globals.css";
import BackgroundLayer from "../components/BackgroundLayer";

export const metadata: Metadata = {
  metadataBase: new URL("https://thinkbuddy-web.vercel.app"),
  title: "ThinkBuddy – Smart Learning Companion",
  description:
    "Smart routine, practice quiz and AI textbook companion for Class 6–Admission students (NCTB + HSC).",
  applicationName: "ThinkBuddy",
  // The app ships its own Bangla/English toggle. Browser auto-translate
  // (Chrome Translate) rewrites React-owned text nodes into <font> wrappers;
  // when login then unmounts the landing tree, React's removeChild throws
  // NotFoundError and the whole page crashes to the error screen.
  other: { google: "notranslate" },
  manifest: "/manifest.json",
  icons: {
    icon: "/favicon.ico",
    apple: "/icon.svg",
  },
  openGraph: {
    title: "ThinkBuddy – Smart Learning Companion",
    description:
      "Smart routine, practice quiz and AI textbook companion for Class 6–Admission students (NCTB + HSC).",
    url: "https://thinkbuddy-web.vercel.app",
    siteName: "ThinkBuddy",
    type: "website",
    images: [{ url: "/icon.svg", alt: "ThinkBuddy logo" }],
  },
  twitter: {
    card: "summary",
    title: "ThinkBuddy – Smart Learning Companion",
    description:
      "Smart routine, practice quiz and AI textbook companion for Class 6–Admission students (NCTB + HSC).",
    images: ["/icon.svg"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f7f2" },
    { media: "(prefers-color-scheme: dark)", color: "#111613" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn" data-theme="light" translate="no" className="notranslate" suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: "html{background:#f4f7f2}html[data-theme='dark']{background:#111613;color-scheme:dark}" }} />
        <link rel="manifest" href="/manifest.json" />
        {/* Bangla webfont in <head>: the old CSS @import could be dropped/
            reordered by the CSS pipeline, leaving Bangla tofu (boxes) on
            devices without a system Bengali font. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=Libre+Franklin:wght@400;500;600;700;800&family=Newsreader:opsz,wght@6..72,500;6..72,600;6..72,700&family=Noto+Sans+Bengali:wght@400;500;600;700&display=swap" rel="stylesheet" />
        {/* Light is the default; only an explicit saved choice enables dark. */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(!localStorage.getItem('tb_theme_v2')){localStorage.setItem('tb_theme_v2','1');localStorage.setItem('tb_theme','light');}var t=localStorage.getItem('tb_theme');t=t==='dark'?'dark':'light';document.documentElement.setAttribute('data-theme',t);document.documentElement.classList.toggle('dark',t==='dark');document.documentElement.style.colorScheme=t;var l=localStorage.getItem('tb_lang');document.documentElement.lang=(l==='en'||l==='bn')?l:'bn';}catch(e){document.documentElement.setAttribute('data-theme','light');}" }} />
      </head>
      <body><BackgroundLayer />{children}</body>
    </html>
  );
}
