"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  aiChatCompletion,
  getAISettings,
  getOmniRouteChatStatus,
  invalidateOmniRouteProbeCache,
  maskApiKey,
} from "@/lib/ai-provider";
import {
  AI_TUNNEL_SECRET_SETTING_KEY,
  generateTunnelSecretToken,
  getExpectedTunnelSecret,
} from "@/lib/ai-tunnel-auth";
import { recordAuditLog } from "@/lib/audit-logger";
import { revalidatePath } from "next/cache";

const AI_CONFIG_ALLOWED_ROLES = new Set(["ADMIN", "SUPER_ADMIN"]);

async function requireAiConfigAdmin() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("Chưa đăng nhập");
  }
  if (!AI_CONFIG_ALLOWED_ROLES.has(session.user.role)) {
    throw new Error("Chỉ Hiệu trưởng (ADMIN) hoặc Quản trị viên hệ thống mới có quyền cấu hình AI.");
  }
  return session;
}

export async function getAISettingsConfig() {
  try {
    await requireAiConfigAdmin();
    const [settings, tunnelSecret] = await Promise.all([
      getAISettings(),
      getExpectedTunnelSecret(),
    ]);
    const maskedApiKey = maskApiKey(settings.apiKey);
    const maskedTunnelSecret = maskApiKey(tunnelSecret);

    return {
      success: true,
      settings: {
        apiBase: settings.apiBase,
        apiKey: maskedApiKey,
        hasApiKey: Boolean(maskedApiKey),
        model: settings.model,
        fallbackModel: settings.fallbackModel,
        hasTunnelSecret: Boolean(tunnelSecret),
        tunnelSecretMasked: maskedTunnelSecret,
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Không thể tải cấu hình AI";
    return { success: false, error: message };
  }
}

export async function saveAISettingsConfig(data: {
  apiBase: string;
  apiKey: string;
  model: string;
  fallbackModel?: string;
}) {
  try {
    const session = await requireAiConfigAdmin();

    const cleanBase = data.apiBase.trim().replace(/\/$/, "");
    const cleanKey = data.apiKey.trim();
    const cleanModel = data.model.trim();
    const cleanFallback = (data.fallbackModel || "").trim();

    if (!cleanBase) {
      return { success: false, error: "Vui lòng nhập URL Cổng OmniRoute" };
    }
    try {
      const parsedUrl = new URL(cleanBase);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return { success: false, error: "URL OmniRoute phải bắt đầu bằng http:// hoặc https://" };
      }
    } catch {
      return { success: false, error: "URL OmniRoute không hợp lệ (vd: https://omni.tenmien.com/v1)" };
    }

    if (!cleanModel) {
      return { success: false, error: "Vui lòng nhập tên Mô hình AI" };
    }

    const ops = [
      prisma.systemSetting.upsert({
        where: { key: "OMNIROUTE_API_BASE" },
        update: { value: cleanBase },
        create: { key: "OMNIROUTE_API_BASE", value: cleanBase },
      }),
      prisma.systemSetting.upsert({
        where: { key: "OMNIROUTE_MODEL" },
        update: { value: cleanModel },
        create: { key: "OMNIROUTE_MODEL", value: cleanModel },
      }),
    ];

    if (cleanFallback) {
      ops.push(
        prisma.systemSetting.upsert({
          where: { key: "OMNIROUTE_FALLBACK_MODEL" },
          update: { value: cleanFallback },
          create: { key: "OMNIROUTE_FALLBACK_MODEL", value: cleanFallback },
        })
      );
    }

    // Only overwrite stored API key if user actually entered a new non-masked key
    const isMaskedOrEmpty = !cleanKey || cleanKey.includes("••••") || cleanKey === "CHANGEME";
    if (!isMaskedOrEmpty) {
      ops.push(
        prisma.systemSetting.upsert({
          where: { key: "OMNIROUTE_API_KEY" },
          update: { value: cleanKey },
          create: { key: "OMNIROUTE_API_KEY", value: cleanKey },
        })
      );
    }

    await prisma.$transaction(ops);
    invalidateOmniRouteProbeCache();

    await recordAuditLog({
      userId: session.user.id,
      userName: session.user.name || "Hiệu trưởng",
      userRole: session.user.role || "ADMIN",
      action: "UPDATE",
      entityName: "SystemSetting",
      entityId: "OMNIROUTE_CONFIG",
      description: `Cập nhật cấu hình OmniRoute AI (URL: ${cleanBase}, Model: ${cleanModel})`,
    });

    revalidatePath("/admin/ai-config");
    revalidatePath("/admin/principal-ai");

    return { success: true };
  } catch (error: unknown) {
    console.error("Error saving AI settings:", error);
    const message = error instanceof Error ? error.message : "";
    return { success: false, error: "Lỗi lưu cấu hình: " + message };
  }
}

export async function rotateTunnelSecretAction() {
  try {
    const session = await requireAiConfigAdmin();
    const newSecret = generateTunnelSecretToken();

    await prisma.systemSetting.upsert({
      where: { key: AI_TUNNEL_SECRET_SETTING_KEY },
      update: { value: newSecret },
      create: { key: AI_TUNNEL_SECRET_SETTING_KEY, value: newSecret },
    });

    await recordAuditLog({
      userId: session.user.id,
      userName: session.user.name || "Hiệu trưởng",
      userRole: session.user.role || "ADMIN",
      action: "UPDATE",
      entityName: "SystemSetting",
      entityId: AI_TUNNEL_SECRET_SETTING_KEY,
      description: "Tạo / xoay vòng khóa đồng bộ Termux X-Tunnel-Secret",
    });

    revalidatePath("/admin/ai-config");
    return { success: true, secret: newSecret, masked: maskApiKey(newSecret) };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Không thể tạo khóa tunnel";
    return { success: false, error: message };
  }
}

export async function getLiveGatewayDiagnostics(force = false) {
  try {
    await requireAiConfigAdmin();
    const status = await getOmniRouteChatStatus({ probe: true, force });
    return { success: true, status };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Không kiểm tra được trạng thái gateway";
    return { success: false, error: message };
  }
}

export async function testAIConnection() {
  try {
    await requireAiConfigAdmin();
  } catch (error: unknown) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Không có quyền kiểm tra kết nối",
      latencyMs: 0,
    };
  }

  const startTime = Date.now();
  const result = await aiChatCompletion({
    prompt: "Xin chào! Hãy xác nhận kết nối OmniRoute thành công bằng 1-2 câu tiếng Việt ngắn gọn.",
    max_tokens: 300,
    temperature: 0.3,
    timeoutMs: 20000,
    strictDataIntegrity: false,
    requireLiveProvider: true,
  });
  const latencyMs = Date.now() - startTime;

  if (result.success && result.provider === "omniroute") {
    return {
      success: true,
      text: result.text,
      latencyMs,
    };
  }

  return {
    success: false,
    error: result.error || "Không thể kết nối trực tiếp tới OmniRoute.",
    latencyMs,
  };
}
