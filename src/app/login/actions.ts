"use server";

import prisma from "@/lib/prisma";

const LEGACY_EMAIL_ALIASES: Record<string, string> = {
  "hieutruong.thpholu@gmail.com": "hieutruong@gmail.com",
  "giaovien.thpholu@gmail.com": "giaovien@gmail.com",
  "hocsinh.thpholu@gmail.com": "hocsinh@gmail.com",
};

export async function getUserRoleByEmail(email: string) {
  try {
    if (!email || !email.trim()) return null;
    const cleanEmail = email.trim().toLowerCase();
    const lookupEmail = LEGACY_EMAIL_ALIASES[cleanEmail] || cleanEmail;
    const user = await prisma.user.findUnique({
      where: { email: lookupEmail },
      select: { role: true, isApproved: true },
    });
    return user?.role || null;
  } catch (error) {
    console.error("Error in getUserRoleByEmail:", error);
    return null;
  }
}
