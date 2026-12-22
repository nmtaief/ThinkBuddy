import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  saveSession,
  generateRandomId,
  BACKEND_GATEWAY_URL,
} from "@/lib/session";
import { SessionUser } from "@/lib/types";

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== "true") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const role = body?.role === "parent" ? "parent" : "student";

    const existingSession = await getSession();
    const deviceId = existingSession?.deviceId || generateRandomId("dev_web");
    const csrfToken = generateRandomId("csrf");

    const rawXff = req.headers.get("x-forwarded-for");
    const rawRealIp = req.headers.get("x-real-ip");
    const xffHops = rawXff ? rawXff.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const clientIp = xffHops.length > 0 ? xffHops[xffHops.length - 1] : (rawRealIp || "127.0.0.1");

    let backendRes: Response;
    try {
      backendRes = await fetch(`${BACKEND_GATEWAY_URL}/v1/auth/demo`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          "X-Client-Form-Factor": "desktop",
          "X-App-Version": "1.0.0",
          "X-Device-Id": deviceId,
          "Accept-Language": "bn",
          "X-Real-IP": clientIp,
          "X-Forwarded-For": clientIp,
          "ngrok-skip-browser-warning": "1",
        },
        body: JSON.stringify({ role }),
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      return NextResponse.json(
        { error: "সার্ভার চালু হচ্ছে, অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।" },
        { status: 504 }
      );
    }

    if (!backendRes.ok) {
      const errData = await backendRes.json().catch(() => ({}));
      return NextResponse.json(
        { error: errData.detail?.message || errData.error?.message || "ডেমো লগইন ব্যর্থ হয়েছে।" },
        { status: backendRes.status }
      );
    }

    const data = await backendRes.json();
    const user: SessionUser = {
      id: data.user?.id,
      name: data.user?.display_name || (role === "parent" ? "ডেমো অভিভাবক" : "ডেমো শিক্ষার্থী"),
      role,
      student_id: data.user?.student_id,
      active_child_id: role === "parent" ? (data.user?.active_child_id || "stu_101") : undefined,
      class_level: data.user?.class_level,
      is_demo: true,
    };

    const now = Date.now();
    await saveSession(
      {
        sessionId: generateRandomId("sess_demo"),
        user,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        deviceId,
        csrfToken,
        createdAt: now,
        lastActiveAt: now,
      },
      7200
    );

    return NextResponse.json({ authenticated: true, is_demo: true, user });
  } catch {
    return NextResponse.json({ error: "ডেমো লগইন ব্যর্থ হয়েছে।" }, { status: 500 });
  }
}
