import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { resolveValidCampusId, resolveValidSchoolId } from "@/lib/tenant-resolver";

export interface AIContextScopeOptions {
  schoolId?: string;
  campusId?: string;
  userRole?: string;
}

/**
 * Dynamic Database Context Engine
 * Synthesizes real-time metrics, attendance, classes, teachers, students,
 * substitute assignments, early warnings, and commendations for the AI,
 * strictly scoped to the caller's tenant and role.
 */
export async function getComprehensiveAIContext(
  query: string,
  scope?: AIContextScopeOptions
): Promise<string> {
  try {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const role = scope?.userRole || "USER";
    const isStudent = role === "STUDENT";
    const isVP = role === "VICE_PRINCIPAL";

    const validSchoolId = scope?.schoolId
      ? await resolveValidSchoolId(scope.schoolId)
      : undefined;
    const validCampusId =
      isVP && scope?.campusId
        ? await resolveValidCampusId(scope.campusId, { schoolId: validSchoolId })
        : undefined;

    const classScopeWhere: Prisma.ClassRoomWhereInput = {};
    if (validSchoolId) classScopeWhere.schoolId = validSchoolId;
    if (validCampusId) classScopeWhere.campusId = validCampusId;

    const hasClassScope = Object.keys(classScopeWhere).length > 0;
    const studentWhere: Prisma.StudentWhereInput = { status: "STUDYING" };
    if (hasClassScope) {
      studentWhere.OR = [
        { classRoom: classScopeWhere },
        ...(validSchoolId ? [{ user: { schoolId: validSchoolId } }] : []),
      ];
    }

    const teacherWhere: Prisma.TeacherWhereInput = {};
    if (validSchoolId || validCampusId) {
      teacherWhere.user = {
        ...(validSchoolId ? { schoolId: validSchoolId } : {}),
        ...(validCampusId ? { campusId: validCampusId } : {}),
      };
    }

    const schoolPointWhere: Prisma.SchoolPointWhereInput = {};
    if (validCampusId) {
      schoolPointWhere.campusId = validCampusId;
    } else if (validSchoolId) {
      schoolPointWhere.campus = { schoolId: validSchoolId };
    }

    const attendanceScope = hasClassScope ? { classRoom: classScopeWhere } : {};

    const [
      totalStudents,
      totalClasses,
      totalTeachers,
      schoolPoints,
      presentRecords,
      absentExcusedRecords,
      absentUnexcusedRecords,
      lateRecords,
      substitutes,
      warnings,
      recentCommendations,
    ] = await Promise.all([
      prisma.student.count({ where: studentWhere }),
      prisma.classRoom.count({ where: classScopeWhere }),
      prisma.teacher.count({ where: teacherWhere }),
      prisma.schoolPoint.findMany({
        where: schoolPointWhere,
        include: { campus: true },
        orderBy: { distanceKm: "asc" },
      }),
      prisma.attendance.findMany({
        where: { date: { gte: todayStart, lte: todayEnd }, status: "PRESENT", ...attendanceScope },
        select: { studentId: true },
        distinct: ["studentId"],
      }),
      prisma.attendance.findMany({
        where: { date: { gte: todayStart, lte: todayEnd }, status: "ABSENT_EXCUSED", ...attendanceScope },
        select: { studentId: true },
        distinct: ["studentId"],
      }),
      prisma.attendance.findMany({
        where: { date: { gte: todayStart, lte: todayEnd }, status: "ABSENT_UNEXCUSED", ...attendanceScope },
        select: { studentId: true },
        distinct: ["studentId"],
      }),
      prisma.attendance.findMany({
        where: { date: { gte: todayStart, lte: todayEnd }, status: "LATE", ...attendanceScope },
        select: { studentId: true },
        distinct: ["studentId"],
      }),
      isStudent
        ? Promise.resolve([])
        : prisma.substituteAssignment.findMany({
            where: { date: { gte: todayStart, lte: todayEnd } },
            take: 10,
          }),
      isStudent
        ? Promise.resolve([])
        : prisma.earlyWarning.findMany({
            where: { isResolved: false },
            orderBy: { createdAt: "desc" },
            take: 5,
          }),
      isStudent
        ? Promise.resolve([])
        : prisma.incident.findMany({
            where: { type: "COMMENDATION", ...(hasClassScope ? { classRoom: classScopeWhere } : {}) },
            include: { student: { include: { user: { select: { name: true } } } } },
            orderBy: { date: "desc" },
            take: 5,
          }),
    ]);

    const presentCount = presentRecords.length;
    const absentExcusedCount = absentExcusedRecords.length;
    const absentUnexcusedCount = absentUnexcusedRecords.length;
    const totalAbsent = absentExcusedCount + absentUnexcusedCount;
    const lateCount = lateRecords.length;

    let entityContext = "";
    const lowerQuery = query.toLowerCase();

    if (!isStudent && (lowerQuery.includes("lớp") || lowerQuery.includes("sĩ số"))) {
      const classesInfo = await prisma.classRoom.findMany({
        where: classScopeWhere,
        include: {
          homeroomTeacher: { include: { user: { select: { name: true } } } },
          _count: { select: { students: true } },
        },
        take: 10,
      });
      entityContext += "\n--- CHI TIẾT CÁC LỚP HỌC ---\n" +
        classesInfo.map((c) => `- Lớp ${c.name} [id=${c.id}]: Sĩ số ${c._count.students} học sinh, GVCN: ${c.homeroomTeacher?.user?.name || "Chưa phân công"}`).join("\n");
    }

    if (!isStudent && (lowerQuery.includes("học sinh") || lowerQuery.includes("em ") || lowerQuery.includes("khen"))) {
      const topStudents = await prisma.student.findMany({
        where: studentWhere,
        take: 10,
        include: {
          user: { select: { name: true } },
          classRoom: { select: { name: true } },
        },
      });
      entityContext += "\n--- DANH SÁCH HỌC SINH ---\n" +
        topStudents.map((s) => `- HS ${s.user.name} (${s.classRoom?.name || "Chưa phân lớp"}) [id=${s.id}]`).join("\n");
    }

    if (!isStudent && (lowerQuery.includes("giáo viên") || lowerQuery.includes("thầy") || lowerQuery.includes("cô"))) {
      const teachersInfo = await prisma.teacher.findMany({
        where: teacherWhere,
        take: 10,
        include: {
          user: { select: { name: true } },
        },
      });
      entityContext += "\n--- CÁN BỘ GIÁO VIÊN ---\n" +
        teachersInfo.map((t) => `- GV: ${t.user.name} [id=${t.id}]`).join("\n");
    }

    const schoolPointCtx = schoolPoints
      .map((sp) => `- Điểm ${sp.name} (${sp.campus.name}) [id=${sp.id}]: ${sp.distanceKm ?? 0}km, Quản lý: ${sp.managerName || "N/A"}`)
      .join("\n");

    const warningsCtx = warnings.length > 0
      ? warnings.map((w) => `- [Mức ${w.level}] ${w.title} (${w.category}) [id=${w.id}]`).join("\n")
      : "Không có cảnh báo hoạt động nào.";

    const subsCtx = substitutes.length > 0
      ? substitutes.map((s) => `- Tiết ${s.period} môn ${s.subjectName}: GV ${s.originalTeacher} nghỉ -> GV ${s.substituteTeacher} dạy thay (${s.status}) [id=${s.id}]`).join("\n")
      : "Hôm nay chưa có điều chuyển dạy thay.";

    const commendCtx = recentCommendations.length > 0
      ? recentCommendations.map((c) => `- HS ${c.student.user.name}: "${c.description}" (bởi ${c.reportedBy}) [id=${c.id}]`).join("\n")
      : "Chưa có ghi nhận tuyên dương gần đây.";

    if (isStudent) {
      return `=== THÔNG TIN CHUNG NHÀ TRƯỜNG (${new Date().toLocaleDateString("vi-VN")}) ===
- Tổng số Học sinh đang học: ${totalStudents} em
- Tổng số Lớp học: ${totalClasses} lớp
- Tổng số Giáo viên: ${totalTeachers} thầy/cô
- Số điểm trường: ${schoolPoints.length} điểm`;
    }

    return `=== CƠ SỞ DỮ LIỆU HỆ THỐNG TRƯỜNG HỌC REAL-TIME (${new Date().toLocaleDateString("vi-VN")}) ===
1. QUY MÔ & TỔNG QUAN:
- Tổng số Học sinh chính thức: ${totalStudents} em
- Tổng số Lớp học: ${totalClasses} lớp
- Tổng số Giáo viên: ${totalTeachers} thầy/cô
- Tổng số Điểm trường vệ tinh: ${schoolPoints.length} điểm

2. SĨ SỐ & ĐIỂM DANH HÔM NAY (${new Date().toLocaleDateString("vi-VN")}):
- Đã có mặt: ${presentCount} học sinh
- Vắng mặt: ${totalAbsent} học sinh (Có phép: ${absentExcusedCount}, Không phép: ${absentUnexcusedCount})
- Đi muộn: ${lateCount} học sinh

3. ĐIỂM TRƯỜNG & KHOẢNG CÁCH:
${schoolPointCtx}

4. ĐIỀU CHUYỂN DẠY THAY HÔM NAY:
${subsCtx}

5. CẢNH BÁO SỚM & AN NINH:
${warningsCtx}

6. TUYÊN DƯƠNG KHEN THƯỞNG GẦN ĐÂY:
${commendCtx}
${entityContext}`;
  } catch (err) {
    console.error("Error in getComprehensiveAIContext:", err);
    return "Không thể trích xuất dữ liệu thực tế hệ thống.";
  }
}
