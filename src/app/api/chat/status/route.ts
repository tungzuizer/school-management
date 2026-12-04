import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getOmniRouteChatStatus } from "@/lib/ai-provider";

export const maxDuration = 60;

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const probe = searchParams.get("probe") === "true" || searchParams.get("probe") === "1";
    const force = searchParams.get("force") === "true" || searchParams.get("force") === "1";

    const status = await getOmniRouteChatStatus({ probe, force });
    const isAdmin = session.user.role === "ADMIN" || session.user.role === "SUPER_ADMIN";

    return NextResponse.json({
      connected: status.connected,
      hasApiBase: status.hasApiBase,
      tunnelUrl: isAdmin ? status.tunnelUrl : undefined,
      info: {
        status: status.connected ? "ok" : "degraded",
        service: "omniroute-phone-chat",
        active_model: status.activeModel,
        primary_model: status.primaryModel,
        fallback_model: status.fallbackModel,
        omniroute_gateway: status.omnirouteGateway,
        is_local_url_on_cloud: status.isLocalUrlOnCloud,
        model_health: status.modelHealth,
      },
    });
  } catch (err: unknown) {
    console.error("[AI Chat Status Error]:", err);
    return NextResponse.json(
      { connected: false, error: "Không kiểm tra được trạng thái OmniRoute." },
      { status: 500 }
    );
  }
}
