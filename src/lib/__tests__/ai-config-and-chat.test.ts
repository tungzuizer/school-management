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

import { getAISettings, maskApiKey } from "@/lib/ai-provider";
import {
  getAISettingsConfig,
  saveAISettingsConfig,
  testAIConnection,
} from "@/app/admin/ai-config/actions";
import { askGeneralAI } from "@/lib/ai-actions";

describe("OmniRoute AI Config & General Chat Security/Feasibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
  });
});
