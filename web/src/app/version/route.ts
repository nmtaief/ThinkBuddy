import { NextResponse } from "next/server";

// Dynamic build info from the deployment environment -- never a
// hardcoded stale version/commit/date.
export async function GET() {
  const commit =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_COMMIT_SHA ||
    "unknown";
  return NextResponse.json(
    {
      version: process.env.NEXT_PUBLIC_APP_VERSION || "1.0.0",
      commit,
      commit_short: commit === "unknown" ? commit : commit.slice(0, 7),
      branch: process.env.VERCEL_GIT_COMMIT_REF || null,
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV || "unknown",
      status: "production",
      framework: "next.js",
      server_time: new Date().toISOString(),
    },
    { status: 200, headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
