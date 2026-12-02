/**
 * FACT-FORCING GATE CONTEXT:
 * 1. Importers/Callers: Vitest test runner (`vitest.config.ts`, `npm test`, `npx vitest run`).
 * 2. Affected APIs: `src/lib/auth.ts`, `authOptions.providers[0].authorize`, `authOptions.callbacks.jwt`, `DEMO_ACCOUNTS_MAP`, `DEMO_EXEMPT_EMAILS`, `DEMO_ACCEPTED_PASSWORDS`.
 * 3. Data Schemas: NextAuth `authorize` & `jwt` return types (`id`, `email`, `name`, `role`, `isApproved`, `mustChangePassword`, `departmentId`, `districtWardId`, `schoolId`, `campusId`).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const SEEDED_SCHOOL_CUID = "cuid_school_pholu_01";
const SEEDED_CAMPUSES = [
  { id: "cuid_cmp_trungtam", name: "Điểm trường Trung tâm (Chính - Phố Lu)", schoolId: SEEDED_SCHOOL_CUID },
  { id: "cuid_cmp_sonha1", name: "Phân hiệu Sơn Hà 1", schoolId: SEEDED_SCHOOL_CUID },
  { id: "cuid_cmp_sonha2", name: "Phân hiệu Sơn Hà 2", schoolId: SEEDED_SCHOOL_CUID },
  { id: "cuid_cmp_sonhai", name: "Phân hiệu Sơn Hải", schoolId: SEEDED_SCHOOL_CUID },
  { id: "cuid_cmp_tanthanh", name: "Phân hiệu Tân Thành", schoolId: SEEDED_SCHOOL_CUID },
  { id: "cuid_cmp_antien", name: "Điểm trường An Tiến", schoolId: SEEDED_SCHOOL_CUID },
];

const mockState = vi.hoisted(() => ({
  seeded: true,
}));

vi.mock("../prisma", () => ({
  default: {
    user: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }: any) => ({
        id: "cuid_created_user",
        ...data,
      })),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue(null),
    },
    school: {
      findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
        if (!mockState.seeded) return null;
        return where?.id === SEEDED_SCHOOL_CUID
          ? { id: SEEDED_SCHOOL_CUID, name: "Trường Tiểu học Phố Lu" }
          : null;
      }),
      findFirst: vi.fn().mockImplementation(async () => {
        if (!mockState.seeded) return null;
        return { id: SEEDED_SCHOOL_CUID, name: "Trường Tiểu học Phố Lu" };
      }),
    },
    campus: {
      findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
        if (!mockState.seeded) return null;
        return SEEDED_CAMPUSES.find((c) => c.id === where?.id) || null;
      }),
      findMany: vi.fn().mockImplementation(async () => {
        return mockState.seeded ? SEEDED_CAMPUSES : [];
      }),
    },
    educationDepartment: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockImplementation(async () =>
        mockState.seeded ? { id: "cuid_dept_laocai" } : null
      ),
    },
    districtWard: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
        if (!mockState.seeded) return null;
        if (where?.code?.equals === "LC-BAOTHANG") return { id: "cuid_ward_pgd" };
        if (where?.code?.equals === "LC-XABAOTHANG") return { id: "cuid_ward_ubnd" };
        return null;
      }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    classRoom: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    student: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue(null),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  },
}));

import {
  DEMO_ACCOUNTS_MAP,
  DEMO_EXEMPT_EMAILS,
  DEMO_ACCEPTED_PASSWORDS,
  authOptions,
} from "../auth";

describe("16 Demo Accounts Authentication & Password Verification", () => {
  const credentialsProvider = authOptions.providers.find(
    (p: any) => p.id === "credentials" || p.name === "credentials"
  ) as any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.seeded = true;
  });

  it("định nghĩa đầy đủ danh mục tài khoản demo nghiệp vụ chuẩn", () => {
    const requiredEmails = [
      "superadmin.vietnam@gmail.com",
      "admin.sogd.laocai@gmail.com",
      "gd.baothang@gmail.com",
      "ubnd.baothang@gmail.com",
      "hieutruong@gmail.com",
      "hieutruong.thpholu@gmail.com",
      "ketoan.thpholu@gmail.com",
      "pht.trungtam@gmail.com",
      "pht.sonha1@gmail.com",
      "pht.sonha2@gmail.com",
      "pht.sonhai@gmail.com",
      "pht.tanthanh@gmail.com",
      "pht.pholu3@gmail.com",
      "pht.antien@gmail.com",
      "to.khoi1@gmail.com",
      "to.khoi2@gmail.com",
      "to.khoi3@gmail.com",
      "to.khoi4@gmail.com",
      "to.khoi5@gmail.com",
      "to.dacthu@gmail.com",
      "giaovien@gmail.com",
      "hocsinh@gmail.com",
      "giaovien.thpholu@gmail.com",
      "hocsinh.thpholu@gmail.com",
    ];

    for (const email of requiredEmails) {
      expect(DEMO_EXEMPT_EMAILS.has(email)).toBe(true);
      expect(DEMO_ACCOUNTS_MAP[email]).toBeDefined();
      expect(DEMO_ACCOUNTS_MAP[email].role).toBeDefined();
      expect(DEMO_ACCOUNTS_MAP[email].name).toBeDefined();
    }
  });

  it("chấp nhận mật khẩu mặc định 123456 trong tập DEMO_ACCEPTED_PASSWORDS", () => {
    expect(DEMO_ACCEPTED_PASSWORDS.has("123456")).toBe(true);
    expect(DEMO_ACCEPTED_PASSWORDS.has("Password@123")).toBe(true);
    expect(DEMO_ACCEPTED_PASSWORDS.has("abc123")).toBe(true);
  });

  it("xác thực fallback thành công cho 16+ tài khoản khi mật khẩu là 123456 mà không yêu cầu đổi mật khẩu", async () => {
    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;
    expect(authorize).toBeDefined();

    const requiredEmails = [
      "superadmin.vietnam@gmail.com",
      "admin.sogd.laocai@gmail.com",
      "gd.baothang@gmail.com",
      "ubnd.baothang@gmail.com",
      "hieutruong@gmail.com",
      "hieutruong.thpholu@gmail.com",
      "ketoan.thpholu@gmail.com",
      "pht.trungtam@gmail.com",
      "pht.sonha1@gmail.com",
      "pht.sonha2@gmail.com",
      "pht.sonhai@gmail.com",
      "pht.tanthanh@gmail.com",
      "pht.antien@gmail.com",
      "to.khoi1@gmail.com",
      "to.khoi2@gmail.com",
      "to.khoi3@gmail.com",
      "to.khoi4@gmail.com",
      "to.khoi5@gmail.com",
      "to.dacthu@gmail.com",
      "giaovien@gmail.com",
      "hocsinh@gmail.com",
      "giaovien.thpholu@gmail.com",
      "hocsinh.thpholu@gmail.com",
    ];

    for (const email of requiredEmails) {
      const user = await authorize({
        email,
        password: "123456",
      });

      expect(user).not.toBeNull();
      expect(user?.email).toBe(email);
      expect(user?.mustChangePassword).toBe(false);
      expect(user?.role).toBe(DEMO_ACCOUNTS_MAP[email].role);
      expect(user?.name).toBeDefined();
    }
  }, 15000);

  it("từ chối mật khẩu không hợp lệ cho tài khoản demo", async () => {
    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;
    const user = await authorize({
      email: "hieutruong.thpholu@gmail.com",
      password: "wrong_password_9999",
    });

    expect(user).toBeNull();
  });

  it("đảm bảo tài khoản Hiệu trưởng có role ADMIN và tên Hiệu trưởng chuẩn", async () => {
    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;
    const principalEmails = [
      "hieutruong.thpholu@gmail.com",
      "hieutruong@school.edu.vn",
      "hieutruong@gmail.com",
      "principal@school.edu.vn",
      "principal.thpholu@gmail.com",
    ];

    for (const email of principalEmails) {
      const user = await authorize({
        email,
        password: "123456",
      });

      expect(user).not.toBeNull();
      expect(user?.role).toBe("ADMIN");
      expect(user?.name).toContain("Hiệu trưởng");
      expect(user?.schoolId).toBe(SEEDED_SCHOOL_CUID);
    }
  });

  it("tự động tự sửa lỗi (Self-Healing) bằng CUID thật khi tài khoản Hiệu trưởng trong DB bị lưu nhầm", async () => {
    const prisma = (await import("../prisma")).default;
    (prisma.user.findUnique as any).mockResolvedValueOnce({
      id: "corrupted-principal-id",
      email: "hieutruong.thpholu@gmail.com",
      password: "$2a$10$invaliddummypasswordhash",
      name: "ThS. Trần Thị Thanh Hà (Hiệu trưởng)",
      role: "STUDENT",
      isApproved: true,
      mustChangePassword: false,
      schoolId: null,
    });

    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;
    const user = await authorize({
      email: "hieutruong.thpholu@gmail.com",
      password: "123456",
    });

    expect(user).not.toBeNull();
    expect(user?.role).toBe("ADMIN");
    expect(user?.schoolId).toBe(SEEDED_SCHOOL_CUID);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "corrupted-principal-id" },
        data: expect.objectContaining({
          role: "ADMIN",
          schoolId: SEEDED_SCHOOL_CUID,
        }),
      })
    );
  });

  it("phân giải đúng CUID campusId và schoolId từ DB cho các Phó Hiệu trưởng phụ trách các điểm trường", async () => {
    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;
    const vpCampuses = [
      { email: "pht.trungtam@gmail.com", campusId: "cuid_cmp_trungtam" },
      { email: "pht.sonha1@gmail.com", campusId: "cuid_cmp_sonha1" },
      { email: "pht.sonha2@gmail.com", campusId: "cuid_cmp_sonha2" },
      { email: "pht.sonhai@gmail.com", campusId: "cuid_cmp_sonhai" },
      { email: "pht.tanthanh@gmail.com", campusId: "cuid_cmp_tanthanh" },
      { email: "pht.antien@gmail.com", campusId: "cuid_cmp_antien" },
    ];

    for (const item of vpCampuses) {
      const user = await authorize({
        email: item.email,
        password: "123456",
      });

      expect(user).not.toBeNull();
      expect(user?.role).toBe("VICE_PRINCIPAL");
      expect(user?.campusId).toBe(item.campusId);
      expect(user?.schoolId).toBe(SEEDED_SCHOOL_CUID);
    }
  });

  it("không gán ID giả định sch_th_pholu/cmp_* khi DB hoàn toàn trống (chưa seed)", async () => {
    mockState.seeded = false;
    const prisma = (await import("../prisma")).default;
    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;

    const user = await authorize({
      email: "pht.sonha1@gmail.com",
      password: "123456",
    });

    expect(user).not.toBeNull();
    expect(user?.role).toBe("VICE_PRINCIPAL");
    expect(user?.schoolId).toBeUndefined();
    expect(user?.campusId).toBeUndefined();
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schoolId: null,
          campusId: null,
        }),
      })
    );
  });

  it("xác thực đúng role SUBJECT_HEAD và schoolId CUID cho tất cả 6 Tổ trưởng Chuyên môn", async () => {
    const authorize = credentialsProvider?.options?.authorize || credentialsProvider?.authorize;
    const subjectHeadEmails = [
      "to.khoi1@gmail.com",
      "to.khoi2@gmail.com",
      "to.khoi3@gmail.com",
      "to.khoi4@gmail.com",
      "to.khoi5@gmail.com",
      "to.dacthu@gmail.com",
    ];

    for (const email of subjectHeadEmails) {
      const user = await authorize({
        email,
        password: "123456",
      });

      expect(user).not.toBeNull();
      expect(user?.role).toBe("SUBJECT_HEAD");
      expect(user?.schoolId).toBe(SEEDED_SCHOOL_CUID);
    }
  });

  it("tự động đồng bộ JWT token cũ (demo-* / sch_th_pholu) sang CUID thật trong DB sau khi seed", async () => {
    const prisma = (await import("../prisma")).default;
    (prisma.user.findUnique as any).mockResolvedValueOnce({
      id: "cuid_real_principal",
      name: "ThS. Trần Thị Thanh Hà",
      email: "hieutruong.thpholu@gmail.com",
      role: "ADMIN",
      isApproved: true,
      mustChangePassword: false,
      departmentId: "cuid_dept_laocai",
      districtWardId: "cuid_ward_ubnd",
      schoolId: SEEDED_SCHOOL_CUID,
      campusId: null,
    });

    const jwtCallback = authOptions.callbacks?.jwt;
    expect(jwtCallback).toBeDefined();

    const refreshedToken = await jwtCallback!({
      token: {
        id: "demo-admin-1700000",
        email: "hieutruong.thpholu@gmail.com",
        role: "ADMIN",
        schoolId: "sch_th_pholu",
        campusId: "cmp_trungtam",
      } as any,
      trigger: undefined,
      session: undefined,
    } as any);

    expect(refreshedToken.id).toBe("cuid_real_principal");
    expect(refreshedToken.schoolId).toBe(SEEDED_SCHOOL_CUID);
    expect(refreshedToken.campusId).toBeUndefined();
  });
});
