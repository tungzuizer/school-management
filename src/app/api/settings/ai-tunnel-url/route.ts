import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { recordAuditLog } from "@/lib/audit-logger";
import { invalidateOmniRouteProbeCache } from "@/lib/ai-provider";
import { getExpectedTunnelSecret, verifyTunnelSecretMatch } from "@/lib/ai-tunnel-auth";

function extractProvidedSecret(req: Request): string {
  const headerSecret = req.headers.get("x-tunnel-secret");
  if (headerSecret) return headerSecret.trim();

  const authHeader = req.headers.get("authorization") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return "";
}

export async function POST(req: Request) {
  try {
    const expectedSecret = await getExpectedTunnelSecret();
    if (!expectedSecret) {
      return NextResponse.json(
        {
          success: false,
          error: "AI_TUNNEL_SECRET chưa được cấu hình trên server. Hãy tạo mã bí mật tại /admin/ai-config.",
        },
        { status: 503 }
      );
    }

    const providedSecret = extractProvidedSecret(req);
    if (!verifyTunnelSecretMatch(providedSecret, expectedSecret)) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: X-Tunnel-Secret không hợp lệ hoặc bị thiếu." },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => null);
    const rawUrl = typeof body?.url === "string" ? body.url.trim().replace(/\/$/, "") : "";
    if (!rawUrl) {
      return NextResponse.json(
        { success: false, error: "Thiếu trường url trong JSON body." },
        { status: 400 }
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return NextResponse.json(
        { success: false, error: "URL tunnel không hợp lệ." },
        { status: 400 }
      );
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return NextResponse.json(
        { success: false, error: "URL tunnel phải bắt đầu bằng https:// hoặc http://." },
        { status: 400 }
      );
    }

    const hostLower = parsed.hostname.toLowerCase();
    if (
      (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") &&
      (hostLower === "localhost" || hostLower === "127.0.0.1")
    ) {
      return NextResponse.json(
        { success: false, error: "Không thể đồng bộ localhost lên môi trường production." },
        { status: 400 }
      );
    }

    await prisma.systemSetting.upsert({
      where: { key: "OMNIROUTE_API_BASE" },
      update: { value: rawUrl },
      create: { key: "OMNIROUTE_API_BASE", value: rawUrl },
    });

    invalidateOmniRouteProbeCache();

    await recordAuditLog({
      userId: "SYSTEM_TERMUX_TUNNEL",
      userName: "Termux Cloudflare Watchdog",
      userRole: "SYSTEM",
      action: "UPDATE",
      entityName: "SystemSetting",
      entityId: "OMNIROUTE_API_BASE",
      description: `Termux đồng bộ tự động URL OmniRoute Tunnel: ${rawUrl}`,
    });

    return NextResponse.json({
      success: true,
      url: rawUrl,
      syncedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    console.error("[AI Tunnel Sync Error]:", err);
    return NextResponse.json(
      { success: false, error: "Lỗi máy chủ khi lưu URL tunnel." },
      { status: 500 }
    );
  }
}
