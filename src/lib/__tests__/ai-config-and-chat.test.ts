/**
 * Tests for OmniRoute AI configuration security, real connection diagnostics,
 * and tenant/role-scoped general chat behavior.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

type MockSessionUser = {
  id: string;
  role: string;
  name: string;
  schoolId?: string;
  campusId?: string;
};

const sessionState = vi.hoisted((): { user: MockSessionUser | null } => ({
  user: {
    id: "cuid_admin_1",
    role: "ADMIN",
    name: "Hiệu trưởng",
    schoolId: "cuid_school_1",
  },
}));

const mockUpsert = vi.fn().mockResolvedValue({});
const mockSystemSettingFindUnique = vi.fn().mockResolvedValue(null);
const mockSystemSettingFindMany = vi.fn().mockResolvedValue([
  { key: "OMNIROUTE_API_BASE", value: "https://omni.example.com/v1" },
  { key: "OMNIROUTE_API_KEY", value: "sk-1234567890abcdef" },
  { key: "OMNIROUTE_MODEL", value: "gemini-2.5-flash" },
]);
const mockStudentFindMany = vi.fn().mockResolvedValue([]);
const mockStudentCount = vi.fn().mockResolvedValue(42);
const mockClassCount = vi.fn().mockResolvedValue(5);
const mockTeacherCount = vi.fn().mockResolvedValue(10);

vi.mock("next-auth", () => ({
  getServerSession: vi.fn().mockImplementation(async () =>
    sessionState.user ? { user: sessionState.user } : null
  ),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/audit-logger", () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/tenant", () => ({
  getTenantContext: vi.fn().mockImplementation(async () => {
    if (!sessionState.user) throw new Error("Chưa đăng nhập");
    return {
      userId: sessionState.user.id,
      userName: sessionState.user.name,
      userRole: sessionState.user.role,
      schoolId: sessionState.user.schoolId,
      campusId: sessionState.user.campusId,
    };
  }),
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    systemSetting: {
      findUnique: (...args: unknown[]) => mockSystemSettingFindUnique(...args),
      findMany: (...args: unknown[]) => mockSystemSettingFindMany(...args),
      upsert: (...args: unknown[]) => mockUpsert(...args),
    },
    $transaction: vi.fn().mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    school: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where?: { id?: string } }) =>
        where?.id === "cuid_school_1" ? { id: "cuid_school_1", name: "TH Phố Lu" } : null
      ),
      findFirst: vi.fn().mockResolvedValue({ id: "cuid_school_1", name: "TH Phố Lu" }),
    },
    campus: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    student: {
      count: (...args: unknown[]) => mockStudentCount(...args),
      findMany: (...args: unknown[]) => mockStudentFindMany(...args),
    },
    classRoom: {
      count: (...args: unknown[]) => mockClassCount(...args),
      findMany: vi.fn().mockResolvedValue([]),
    },
    teacher: {
      count: (...args: unknown[]) => mockTeacherCount(...args),
      findMany: vi.fn().mockResolvedValue([]),
    },
    schoolPoint: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendance: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    substituteAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    earlyWarning: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    incident: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}));

import {
  buildSlidingWindowMessages,
  getAISettings,
  invalidateOmniRouteProbeCache,
  maskApiKey,
} from "@/lib/ai-provider";
import {
  getAISettingsConfig,
  rotateTunnelSecretAction,
  saveAISettingsConfig,
  testAIConnection,
} from "@/app/admin/ai-config/actions";
import { askGeneralAI } from "@/lib/ai-actions";
import { POST as syncTunnelUrlRoute } from "@/app/api/settings/ai-tunnel-url/route";
import { GET as chatStatusRoute } from "@/app/api/chat/status/route";
import { POST as chatRoute } from "@/app/api/chat/route";

describe("OmniRoute AI Config & General Chat Security/Feasibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateOmniRouteProbeCache();
    mockSystemSettingFindUnique.mockResolvedValue(null);
    sessionState.user = {
      id: "cuid_admin_1",
      role: "ADMIN",
      name: "Hiệu trưởng",
      schoolId: "cuid_school_1",
    };
  });

  it("maskApiKey hides the secret middle portion and ignores CHANGEME placeholder", () => {
    expect(maskApiKey("sk-1234567890abcdef")).toBe("sk-1234••••cdef");
    expect(maskApiKey("CHANGEME")).toBe("");
    expect(maskApiKey("")).toBe("");
  });

  it("blocks non-admin users from reading or saving OmniRoute API settings", async () => {
    sessionState.user = { id: "u_teacher", role: "TEACHER", name: "GV" };
    const getRes = await getAISettingsConfig();
    expect(getRes.success).toBe(false);

    const saveRes = await saveAISettingsConfig({
      apiBase: "https://omni.example.com/v1",
      apiKey: "sk-newkey-123456789",
      model: "gpt-4o-mini",
    });
    expect(saveRes.success).toBe(false);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("returns masked API key to admin and preserves existing key when masked value is re-submitted", async () => {
    const getRes = await getAISettingsConfig();
    expect(getRes.success).toBe(true);
    expect(getRes.settings?.apiKey).toBe("sk-1234••••cdef");
    expect(getRes.settings?.hasApiKey).toBe(true);

    const saveRes = await saveAISettingsConfig({
      apiBase: "https://omni.example.com/v1",
      apiKey: "sk-1234••••cdef",
      model: "gpt-4o-mini",
    });
    expect(saveRes.success).toBe(true);
    expect(mockUpsert).toHaveBeenCalledTimes(2); // only base + model, not overwriting API key
  });

  it("rejects invalid OmniRoute URL formats cleanly", async () => {
    const res = await saveAISettingsConfig({
      apiBase: "not-a-valid-url",
      apiKey: "sk-new-key-123456",
      model: "gpt-4o-mini",
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("URL");
  });

  it("testAIConnection does not report fake success when live OmniRoute is not verified", async () => {
    const res = await testAIConnection();
    expect(res.success).toBe(false);
  });

  it("askGeneralAI rejects unauthenticated requests and suppresses student list queries for STUDENT role", async () => {
    sessionState.user = null;
    const unauth = await askGeneralAI("Xin chào");
    expect(unauth.success).toBe(false);

    sessionState.user = {
      id: "u_student",
      role: "STUDENT",
      name: "Học sinh A",
      schoolId: "cuid_school_1",
    };
    const studentRes = await askGeneralAI("Cho em xin danh sách học sinh và mẹo ôn thi");
    expect(studentRes.success).toBe(true);
    expect(mockStudentFindMany).not.toHaveBeenCalled();
    expect(mockStudentCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            { classRoom: { schoolId: "cuid_school_1" } },
            { user: { schoolId: "cuid_school_1" } },
          ]),
        }),
      })
    );
  });

  it("defaults model to agy/gemini-3.1-flash-lite when no OMNIROUTE_MODEL is configured", async () => {
    mockSystemSettingFindMany.mockResolvedValueOnce([]);
    const settings = await getAISettings();
    expect(settings.model).toBe("agy/gemini-3.1-flash-lite");
    expect(settings.fallbackModel).toBe("antigravity/claude-sonnet-4-6");
  });

  it("buildSlidingWindowMessages enforces maxTurns, maxChars, PII masking, and keeps newest turn", () => {
    const history = Array.from({ length: 15 }, (_, idx) => ({
      role: idx % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: `Tin nhắn ${idx + 1} sdt 0912345678`,
    }));
    const windowed = buildSlidingWindowMessages(history, "Bạn là trợ lý.", 12, 180);
    expect(windowed[0]).toEqual({ role: "system", content: "Bạn là trợ lý." });
    expect(windowed.length).toBeLessThanOrEqual(13);
    const last = windowed[windowed.length - 1];
    expect(last.content).toContain("Tin nhắn 15");
    expect(last.content).toContain("091****678");
  });

  it("POST /api/settings/ai-tunnel-url fails closed without secret, rejects bad secret/url, and saves valid URL", async () => {
    const unconfiguredRes = await syncTunnelUrlRoute(
      new Request("https://app.test/api/settings/ai-tunnel-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://abc.trycloudflare.com" }),
      })
    );
    expect(unconfiguredRes.status).toBe(503);

    mockSystemSettingFindUnique.mockResolvedValue({
      key: "AI_TUNNEL_SECRET",
      value: "super-secret-token-1234",
    });

    const badSecretRes = await syncTunnelUrlRoute(
      new Request("https://app.test/api/settings/ai-tunnel-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Tunnel-Secret": "wrong-secret",
        },
        body: JSON.stringify({ url: "https://abc.trycloudflare.com" }),
      })
    );
    expect(badSecretRes.status).toBe(401);

    const badUrlRes = await syncTunnelUrlRoute(
      new Request("https://app.test/api/settings/ai-tunnel-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Tunnel-Secret": "super-secret-token-1234",
        },
        body: JSON.stringify({ url: "not-a-url" }),
      })
    );
    expect(badUrlRes.status).toBe(400);

    const okRes = await syncTunnelUrlRoute(
      new Request("https://app.test/api/settings/ai-tunnel-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Tunnel-Secret": "super-secret-token-1234",
        },
        body: JSON.stringify({ url: "https://new-tunnel.trycloudflare.com/" }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: "OMNIROUTE_API_BASE" },
        update: { value: "https://new-tunnel.trycloudflare.com" },
      })
    );
  });

  it("GET /api/chat/status requires auth, caches probe 90s, and falls back to fallback_model when primary fails", async () => {
    sessionState.user = null;
    const unauthStatus = await chatStatusRoute(new Request("https://app.test/api/chat/status"));
    expect(unauthStatus.status).toBe(401);

    sessionState.user = {
      id: "cuid_admin_1",
      role: "ADMIN",
      name: "Hiệu trưởng",
      schoolId: "cuid_school_1",
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      if (parsedBody.model === "gemini-2.5-flash") {
        return new Response("quota exceeded", { status: 429 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "1" } }] }), { status: 200 });
    });

    try {
      const probe1 = await chatStatusRoute(new Request("https://app.test/api/chat/status?probe=true"));
      expect(probe1.status).toBe(200);
      const data1 = await probe1.json();
      expect(data1.connected).toBe(true);
      expect(data1.info.active_model).toBe("antigravity/claude-sonnet-4-6");

      // Second probe within 90s TTL should reuse cached health results (only /models ping called)
      const callsBefore = fetchSpy.mock.calls.length;
      const probe2 = await chatStatusRoute(new Request("https://app.test/api/chat/status?probe=true"));
      expect(probe2.status).toBe(200);
      expect(fetchSpy.mock.calls.length - callsBefore).toBe(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("GET /api/chat/status treats 401 on /v1/models as reachable gateway and verifies /v1/chat/completions", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ error: { code: "invalid_api_key" } }), { status: 401 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "1" } }] }), { status: 200 });
    });

    try {
      const res = await chatStatusRoute(new Request("https://app.test/api/chat/status?probe=true&force=true"));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.connected).toBe(true);
      expect(data.info.omniroute_gateway).toBe("connected");
      expect(data.info.active_model).toBe("gemini-2.5-flash");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("POST /api/chat streams SSE chunks and enforces authentication and STUDENT scoping", async () => {
    sessionState.user = null;
    const unauthChat = await chatRoute(
      new Request("https://app.test/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "Xin chào" }] }),
      })
    );
    expect(unauthChat.status).toBe(401);

    sessionState.user = {
      id: "u_student",
      role: "STUDENT",
      name: "Học sinh A",
      schoolId: "cuid_school_1",
    };
    const sseRes = await chatRoute(
      new Request("https://app.test/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Cho em xin danh sách học sinh và mẹo ôn thi" }],
          stream: true,
        }),
      })
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const bodyText = await sseRes.text();
    expect(bodyText).toContain("event: meta");
    expect(bodyText).toContain("data: [DONE]");
    expect(mockStudentFindMany).not.toHaveBeenCalled();
  });

  it("rotateTunnelSecretAction blocks non-admins and creates token for ADMIN", async () => {
    sessionState.user = { id: "u_teacher", role: "TEACHER", name: "GV" };
    const denied = await rotateTunnelSecretAction();
    expect(denied.success).toBe(false);

    sessionState.user = { id: "cuid_admin_1", role: "ADMIN", name: "Hiệu trưởng", schoolId: "cuid_school_1" };
    const ok = await rotateTunnelSecretAction();
    expect(ok.success).toBe(true);
    expect(ok.secret).toMatch(/^[a-f0-9]{32}$/);
  });
});
