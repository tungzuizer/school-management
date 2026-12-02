/**
 * Database-backed tenant & foreign-key resolver.
 *
 * Prevents hardcoded/legacy demo IDs ("sch_th_pholu", "cmp_*", "demo-*") or
 * stale JWT session IDs from causing empty query results or Prisma foreign-key
 * violations (e.g. User_schoolId_fkey) across fresh or re-seeded databases.
 */

import prisma from "./prisma";

export const LEGACY_SCHOOL_IDS = new Set(["sch_th_pholu"]);

export const LEGACY_CAMPUS_KEYWORDS: Record<string, string[]> = {
  cmp_trungtam: ["trung tâm", "trung tam", "chính"],
  cmp_sonha1: ["sơn hà 1", "son ha 1"],
  cmp_sonha2: ["sơn hà 2", "son ha 2"],
  cmp_sonhai: ["sơn hải", "son hai"],
  cmp_pholu3: ["phố lu 3", "pho lu 3", "tân thành", "tan thanh"],
  cmp_tanthanh: ["tân thành", "tan thanh"],
  cmp_antien: ["an tiến", "an tien"],
};

export const LEGACY_DEPARTMENT_IDS = new Set(["sogd_laocai"]);

export const LEGACY_WARD_KEYWORDS: Record<string, { code?: string; keywords: string[] }> = {
  pgd_baothang: { code: "LC-BAOTHANG", keywords: ["phòng giáo dục", "phong giao duc", "bảo thắng"] },
  ubnd_pholu: { code: "LC-XABAOTHANG", keywords: ["ubnd", "xã bảo thắng", "phố lu"] },
};

function hasPrismaMethod(model: unknown, method: string): boolean {
  return Boolean(model && typeof (model as Record<string, unknown>)[method] === "function");
}

function normalizeText(value?: string | null): string {
  if (!value) return "";
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

export function isLegacyOrDemoId(id?: string | null): boolean {
  if (!id) return false;
  const trimmed = id.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith("demo-") ||
    LEGACY_SCHOOL_IDS.has(trimmed) ||
    trimmed in LEGACY_CAMPUS_KEYWORDS ||
    LEGACY_DEPARTMENT_IDS.has(trimmed) ||
    trimmed in LEGACY_WARD_KEYWORDS ||
    trimmed.startsWith("sch_") ||
    trimmed.startsWith("cmp_") ||
    trimmed.startsWith("sogd_") ||
    trimmed.startsWith("pgd_") ||
    trimmed.startsWith("ubnd_")
  );
}

/**
 * Resolves a candidate schoolId to an existing School.id in PostgreSQL.
 * Returns `undefined` if no matching School exists (never returns a stale/fake ID).
 */
export async function resolveValidSchoolId(
  candidateSchoolId?: string | null,
  options?: { fallbackToFirst?: boolean; preferredNameHint?: string }
): Promise<string | undefined> {
  const cleanId = candidateSchoolId?.trim() || undefined;
  const hasSchoolModel = hasPrismaMethod((prisma as any)?.school, "findUnique");

  if (!hasSchoolModel) {
    if (cleanId && !isLegacyOrDemoId(cleanId)) {
      return cleanId;
    }
    return undefined;
  }

  try {
    if (cleanId) {
      const exact = await prisma.school.findUnique({
        where: { id: cleanId },
        select: { id: true },
      });
      if (exact) return exact.id;
    }

    const shouldResolveFallback =
      Boolean(options?.fallbackToFirst) ||
      Boolean(options?.preferredNameHint) ||
      isLegacyOrDemoId(cleanId);

    if (!shouldResolveFallback || !hasPrismaMethod((prisma as any)?.school, "findFirst")) {
      return undefined;
    }

    const hint = options?.preferredNameHint || (cleanId === "sch_th_pholu" ? "Phố Lu" : undefined);
    if (hint) {
      const hinted = await prisma.school.findFirst({
        where: { name: { contains: hint, mode: "insensitive" } },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (hinted) return hinted.id;
    }

    const firstSchool = await prisma.school.findFirst({
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    return firstSchool?.id;
  } catch (err) {
    console.error("resolveValidSchoolId error:", err);
    return undefined;
  }
}

/**
 * Resolves a candidate campusId (or semantic campus hint) to an existing Campus.id in PostgreSQL.
 */
export async function resolveValidCampusId(
  candidateCampusId?: string | null,
  options?: { schoolId?: string; preferredNameHint?: string }
): Promise<string | undefined> {
  const cleanId = candidateCampusId?.trim() || undefined;
  const hasCampusModel = hasPrismaMethod((prisma as any)?.campus, "findUnique");

  if (!hasCampusModel) {
    if (cleanId && !isLegacyOrDemoId(cleanId)) {
      return cleanId;
    }
    return undefined;
  }

  try {
    if (cleanId) {
      const exact = await prisma.campus.findUnique({
        where: { id: cleanId },
        select: { id: true, schoolId: true },
      });
      if (exact) {
        if (options?.schoolId && exact.schoolId !== options.schoolId) {
          return undefined;
        }
        return exact.id;
      }
    }

    const keywords: string[] = [];
    if (cleanId && LEGACY_CAMPUS_KEYWORDS[cleanId]) {
      keywords.push(...LEGACY_CAMPUS_KEYWORDS[cleanId]);
    }
    if (options?.preferredNameHint) {
      keywords.push(options.preferredNameHint);
    }

    if (keywords.length === 0 || !hasPrismaMethod((prisma as any)?.campus, "findMany")) {
      return undefined;
    }

    const campuses = await prisma.campus.findMany({
      where: options?.schoolId ? { schoolId: options.schoolId } : undefined,
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    });

    const normalizedKeywords = keywords.map(normalizeText).filter(Boolean);
    for (const kw of normalizedKeywords) {
      const match = campuses.find((c) => normalizeText(c.name).includes(kw));
      if (match) return match.id;
    }

    return undefined;
  } catch (err) {
    console.error("resolveValidCampusId error:", err);
    return undefined;
  }
}

/**
 * Resolves a candidate departmentId to an existing EducationDepartment.id in PostgreSQL.
 */
export async function resolveValidDepartmentId(
  candidateDeptId?: string | null,
  options?: { codeHint?: string; nameHint?: string }
): Promise<string | undefined> {
  const cleanId = candidateDeptId?.trim() || undefined;
  const hasDeptModel = hasPrismaMethod((prisma as any)?.educationDepartment, "findUnique");

  if (!hasDeptModel) {
    if (cleanId && !isLegacyOrDemoId(cleanId)) {
      return cleanId;
    }
    return undefined;
  }

  try {
    if (cleanId) {
      const exact = await prisma.educationDepartment.findUnique({
        where: { id: cleanId },
        select: { id: true },
      });
      if (exact) return exact.id;
    }

    const isLegacy = isLegacyOrDemoId(cleanId);
    const codeHint = options?.codeHint || (cleanId === "sogd_laocai" ? "LC-SGDDT" : undefined);
    const nameHint = options?.nameHint || (cleanId === "sogd_laocai" ? "Lào Cai" : undefined);

    if (!isLegacy && !codeHint && !nameHint) {
      return undefined;
    }

    if (hasPrismaMethod((prisma as any)?.educationDepartment, "findFirst")) {
      if (codeHint) {
        const byCode = await prisma.educationDepartment.findFirst({
          where: { code: { equals: codeHint, mode: "insensitive" } },
          select: { id: true },
        });
        if (byCode) return byCode.id;
      }
      if (nameHint) {
        const byName = await prisma.educationDepartment.findFirst({
          where: { name: { contains: nameHint, mode: "insensitive" } },
          select: { id: true },
        });
        if (byName) return byName.id;
      }
    }

    return undefined;
  } catch (err) {
    console.error("resolveValidDepartmentId error:", err);
    return undefined;
  }
}

/**
 * Resolves a candidate districtWardId to an existing DistrictWard.id in PostgreSQL.
 */
export async function resolveValidDistrictWardId(
  candidateWardId?: string | null,
  options?: { codeHint?: string; nameHint?: string }
): Promise<string | undefined> {
  const cleanId = candidateWardId?.trim() || undefined;
  const hasWardModel = hasPrismaMethod((prisma as any)?.districtWard, "findUnique");

  if (!hasWardModel) {
    if (cleanId && !isLegacyOrDemoId(cleanId)) {
      return cleanId;
    }
    return undefined;
  }

  try {
    if (cleanId) {
      const exact = await prisma.districtWard.findUnique({
        where: { id: cleanId },
        select: { id: true },
      });
      if (exact) return exact.id;
    }

    const legacyMeta = cleanId ? LEGACY_WARD_KEYWORDS[cleanId] : undefined;
    const codeHint = options?.codeHint || legacyMeta?.code;
    const keywords = [
      ...(options?.nameHint ? [options.nameHint] : []),
      ...(legacyMeta?.keywords || []),
    ];

    if (!isLegacyOrDemoId(cleanId) && !codeHint && keywords.length === 0) {
      return undefined;
    }

    if (codeHint && hasPrismaMethod((prisma as any)?.districtWard, "findFirst")) {
      const byCode = await prisma.districtWard.findFirst({
        where: { code: { equals: codeHint, mode: "insensitive" } },
        select: { id: true },
      });
      if (byCode) return byCode.id;
    }

    if (keywords.length > 0 && hasPrismaMethod((prisma as any)?.districtWard, "findMany")) {
      const wards = await prisma.districtWard.findMany({
        select: { id: true, name: true },
        orderBy: { createdAt: "asc" },
      });
      const normKeywords = keywords.map(normalizeText).filter(Boolean);
      for (const kw of normKeywords) {
        const match = wards.find((w) => normalizeText(w.name).includes(kw));
        if (match) return match.id;
      }
    }

    return undefined;
  } catch (err) {
    console.error("resolveValidDistrictWardId error:", err);
    return undefined;
  }
}

export interface OrgHints {
  schoolId?: string | null;
  campusId?: string | null;
  departmentId?: string | null;
  districtWardId?: string | null;
  schoolNameHint?: string;
  campusNameHint?: string;
  departmentCodeHint?: string;
  departmentNameHint?: string;
  districtWardCodeHint?: string;
  districtWardNameHint?: string;
}

export interface ResolvedOrgIds {
  schoolId?: string;
  campusId?: string;
  departmentId?: string;
  districtWardId?: string;
}

/**
 * Resolves school/campus/department/ward IDs strictly against live DB rows.
 * Suitable for both auth creation/self-healing and server-action inputs.
 */
export async function resolveTenantOrgIds(
  hints: OrgHints,
  options?: { fallbackToFirstSchool?: boolean }
): Promise<ResolvedOrgIds> {
  const hasAnySchoolInput = Boolean(hints.schoolId || hints.schoolNameHint || options?.fallbackToFirstSchool);
  let schoolId = hasAnySchoolInput
    ? await resolveValidSchoolId(hints.schoolId, {
        fallbackToFirst: options?.fallbackToFirstSchool,
        preferredNameHint: hints.schoolNameHint,
      })
    : undefined;

  const hasAnyCampusInput = Boolean(hints.campusId || hints.campusNameHint);
  const campusId = hasAnyCampusInput
    ? await resolveValidCampusId(hints.campusId, {
        schoolId,
        preferredNameHint: hints.campusNameHint,
      })
    : undefined;

  if (!schoolId && campusId && hasPrismaMethod((prisma as any)?.campus, "findUnique")) {
    try {
      const campus = await prisma.campus.findUnique({
        where: { id: campusId },
        select: { schoolId: true },
      });
      if (campus?.schoolId) {
        schoolId = campus.schoolId;
      }
    } catch {
      /* ignore */
    }
  }

  const [departmentId, districtWardId] = await Promise.all([
    hints.departmentId || hints.departmentCodeHint || hints.departmentNameHint
      ? resolveValidDepartmentId(hints.departmentId, {
          codeHint: hints.departmentCodeHint,
          nameHint: hints.departmentNameHint,
        })
      : Promise.resolve(undefined),
    hints.districtWardId || hints.districtWardCodeHint || hints.districtWardNameHint
      ? resolveValidDistrictWardId(hints.districtWardId, {
          codeHint: hints.districtWardCodeHint,
          nameHint: hints.districtWardNameHint,
        })
      : Promise.resolve(undefined),
  ]);

  return { schoolId, campusId, departmentId, districtWardId };
}

export interface SyncableIdentity {
  id?: string;
  email?: string | null;
  name?: string | null;
  role?: string;
  isApproved?: boolean;
  mustChangePassword?: boolean;
  departmentId?: string;
  districtWardId?: string;
  schoolId?: string;
  campusId?: string;
}

/**
 * Re-synchronizes a JWT/session identity with the live PostgreSQL User and
 * organizational tables so stale cookies (e.g. from before seeding or holding
 * legacy IDs like "sch_th_pholu") automatically heal without manual relogin.
 */
export async function syncTenantIdentityFromDb(
  identity: SyncableIdentity
): Promise<SyncableIdentity> {
  const hasUserFindUnique = hasPrismaMethod((prisma as any)?.user, "findUnique");
  if (!hasUserFindUnique) {
    return {
      ...identity,
      schoolId: isLegacyOrDemoId(identity.schoolId) ? undefined : identity.schoolId,
      campusId: isLegacyOrDemoId(identity.campusId) ? undefined : identity.campusId,
      departmentId: isLegacyOrDemoId(identity.departmentId) ? undefined : identity.departmentId,
      districtWardId: isLegacyOrDemoId(identity.districtWardId) ? undefined : identity.districtWardId,
    };
  }

  try {
    let dbUser: {
      id: string;
      name: string;
      email: string;
      role: string;
      isApproved: boolean;
      mustChangePassword: boolean;
      departmentId: string | null;
      districtWardId: string | null;
      schoolId: string | null;
      campusId: string | null;
    } | null = null;

    if (identity.id && !identity.id.startsWith("demo-")) {
      dbUser = await prisma.user.findUnique({
        where: { id: identity.id },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isApproved: true,
          mustChangePassword: true,
          departmentId: true,
          districtWardId: true,
          schoolId: true,
          campusId: true,
        },
      });
    }

    if (!dbUser && identity.email) {
      dbUser = await prisma.user.findUnique({
        where: { email: identity.email.trim().toLowerCase() },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isApproved: true,
          mustChangePassword: true,
          departmentId: true,
          districtWardId: true,
          schoolId: true,
          campusId: true,
        },
      });
    }

    if (dbUser) {
      const resolved = await resolveTenantOrgIds({
        schoolId: dbUser.schoolId,
        campusId: dbUser.campusId,
        departmentId: dbUser.departmentId,
        districtWardId: dbUser.districtWardId,
      });

      return {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        role: dbUser.role,
        isApproved: dbUser.isApproved,
        mustChangePassword: dbUser.mustChangePassword,
        departmentId: resolved.departmentId,
        districtWardId: resolved.districtWardId,
        schoolId: resolved.schoolId,
        campusId: resolved.campusId,
      };
    }

    // No DB user yet (e.g. unseeded DB / offline demo fallback) — strip any unverified/mock org IDs
    const resolved = await resolveTenantOrgIds({
      schoolId: identity.schoolId,
      campusId: identity.campusId,
      departmentId: identity.departmentId,
      districtWardId: identity.districtWardId,
    });

    return {
      ...identity,
      departmentId: resolved.departmentId,
      districtWardId: resolved.districtWardId,
      schoolId: resolved.schoolId,
      campusId: resolved.campusId,
    };
  } catch (err) {
    console.error("syncTenantIdentityFromDb error:", err);
    return {
      ...identity,
      schoolId: isLegacyOrDemoId(identity.schoolId) ? undefined : identity.schoolId,
      campusId: isLegacyOrDemoId(identity.campusId) ? undefined : identity.campusId,
      departmentId: isLegacyOrDemoId(identity.departmentId) ? undefined : identity.departmentId,
      districtWardId: isLegacyOrDemoId(identity.districtWardId) ? undefined : identity.districtWardId,
    };
  }
}

