/**
 * Tests verifying that stale session IDs ("sch_th_pholu", "cmp_trungtam", "demo-*")
 * never cause empty student listings or User_schoolId_fkey foreign-key failures.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const REAL_SCHOOL_ID = "cmwsulu42000so29g3yrakpck";
const REAL_CLASS_ID = "cmwsulu420010o29g_class1a1";
const REAL_CAMPUS_ID = "cmwsulu42000to29g_trungtam";

const state = vi.hoisted(() => ({
  hasSchool: true,
  tenantSchoolId: "sch_th_pholu",
  tenantCampusId: "cmp_trungtam" as string | undefined,
  tenantRole: "ADMIN",
}));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn().mockResolvedValue({
    user: {
      id: "cuid_admin_01",
      email: "hieutruong.thpholu@gmail.com",
      name: "Hiệu trưởng",
      role: "ADMIN",
    },
  }),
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
  getTenantContext: vi.fn().mockImplementation(async () => ({
    userId: "cuid_admin_01",
    userName: "Hiệu trưởng",
    userRole: state.tenantRole,
    userEmail: "hieutruong.thpholu@gmail.com",
    schoolId: state.tenantSchoolId,
    campusId: state.tenantCampusId,
  })),
  isSuperAdmin: vi.fn().mockReturnValue(false),
}));

const mockUserCreate = vi.fn().mockResolvedValue({ id: "cuid_new_user" });
const mockStudentFindMany = vi.fn().mockResolvedValue([]);
const mockStudentCount = vi.fn().mockResolvedValue(0);

vi.mock("@/lib/prisma", () => ({
  default: {
    school: {
      findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
        if (!state.hasSchool) return null;
        return where?.id === REAL_SCHOOL_ID ? { id: REAL_SCHOOL_ID, name: "Trường Tiểu học Phố Lu" } : null;
      }),
      findFirst: vi.fn().mockImplementation(async () => {
        if (!state.hasSchool) return null;
        return { id: REAL_SCHOOL_ID, name: "Trường Tiểu học Phố Lu" };
      }),
    },
    campus: {
      findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
        if (!state.hasSchool) return null;
        return where?.id === REAL_CAMPUS_ID
          ? { id: REAL_CAMPUS_ID, name: "Điểm trường Trung tâm", schoolId: REAL_SCHOOL_ID }
          : null;
      }),
      findMany: vi.fn().mockImplementation(async () => {
        if (!state.hasSchool) return [];
        return [{ id: REAL_CAMPUS_ID, name: "Điểm trường Trung tâm (Chính - Phố Lu)" }];
      }),
    },
    districtWard: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    educationDepartment: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    classRoom: {
      findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
        if (where?.id === REAL_CLASS_ID) {
          return { id: REAL_CLASS_ID, gradeLevel: 1, schoolId: REAL_SCHOOL_ID };
        }
        return null;
      }),
      findMany: vi.fn().mockImplementation(async () => [
        { id: REAL_CLASS_ID, schoolId: REAL_SCHOOL_ID, gradeLevel: 1 },
      ]),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: (...args: any[]) => mockUserCreate(...args),
    },
    student: {
      findMany: (...args: any[]) => mockStudentFindMany(...args),
      count: (...args: any[]) => mockStudentCount(...args),
    },
    teacher: {
      create: vi.fn().mockResolvedValue({ id: "cuid_t" }),
    },
  },
}));

import { getStudents, createStudent, createBulkStudents } from "@/app/admin/students/actions";
import { createTeacher, createBulkTeachers } from "@/app/admin/teachers/actions";
import { createUserAccount } from "@/app/admin/users-manager/actions";
import { resolveValidSchoolId } from "@/lib/tenant-resolver";

describe("Tenant ID Resolution & Foreign Key Safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.hasSchool = true;
    state.tenantSchoolId = "sch_th_pholu";
    state.tenantCampusId = "cmp_trungtam";
    state.tenantRole = "ADMIN";
  });

  it("resolveValidSchoolId never returns an unverified or legacy sch_th_pholu ID", async () => {
    expect(await resolveValidSchoolId("sch_th_pholu")).toBe(REAL_SCHOOL_ID);

    state.hasSchool = false;
    expect(await resolveValidSchoolId("sch_th_pholu", { fallbackToFirst: true })).toBeUndefined();
    expect(await resolveValidSchoolId("nonexistent_cuid_123")).toBeUndefined();
  });

  it("getStudents does not filter by stale cmp_trungtam for ADMIN role", async () => {
    await getStudents({ page: 1, pageSize: 24 });

    expect(mockStudentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
      })
    );
  });

  it("createStudent resolves stale session schoolId to real DB CUID (or undefined when DB empty)", async () => {
    const res1 = await createStudent({ name: "Nguyễn Văn Test" });
    expect(res1.success).toBe(true);
    expect(mockUserCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schoolId: REAL_SCHOOL_ID,
        }),
      })
    );

    vi.clearAllMocks();
    state.hasSchool = false;
    const res2 = await createStudent({ name: "Nguyễn Văn EmptyDB" });
    expect(res2.success).toBe(true);
    expect(mockUserCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schoolId: undefined,
        }),
      })
    );
  });

  it("createBulkStudents prioritizes valid class schoolId and never passes sch_th_pholu", async () => {
    const res = await createBulkStudents([
      { name: "Học Sinh Bulk 1", classId: REAL_CLASS_ID },
    ]);

    expect(res.success).toBe(true);
    expect(res.count).toBe(1);
    expect(mockUserCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schoolId: REAL_SCHOOL_ID,
        }),
      })
    );
  });

  it("createTeacher & createBulkTeachers never pass stale sch_th_pholu when DB has no matching school", async () => {
    state.hasSchool = false;

    const singleRes = await createTeacher({ name: "Giáo Viên Test" });
    expect(singleRes.success).toBe(true);
    expect(mockUserCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schoolId: undefined,
        }),
      })
    );

    vi.clearAllMocks();
    const bulkRes = await createBulkTeachers([{ name: "Giáo Viên Bulk" }]);
    expect(bulkRes.success).toBe(true);
    expect(mockUserCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schoolId: undefined,
        }),
      })
    );
  });

  it("createUserAccount rejects nonexistent schoolId/campusId cleanly before hitting User_schoolId_fkey", async () => {
    const resBadSchool = await createUserAccount({
      name: "Người Dùng Test",
      email: "nguoidung.test@gmail.com",
      role: "TEACHER" as any,
      schoolId: "nonexistent_school_cuid",
    });

    expect(resBadSchool.success).toBe(false);
    expect(resBadSchool.error).toContain("Trường học");
    expect(mockUserCreate).not.toHaveBeenCalled();

    const resBadCampus = await createUserAccount({
      name: "Người Dùng Test 2",
      email: "nguoidung2.test@gmail.com",
      role: "VICE_PRINCIPAL" as any,
      campusId: "nonexistent_campus_cuid",
    });

    expect(resBadCampus.success).toBe(false);
    expect(resBadCampus.error).toContain("Phân hiệu");
    expect(mockUserCreate).not.toHaveBeenCalled();
  });
});

