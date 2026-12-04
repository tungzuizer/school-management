import crypto from "crypto";
import prisma from "@/lib/prisma";

export const AI_TUNNEL_SECRET_SETTING_KEY = "AI_TUNNEL_SECRET";

/**
 * Resolves the expected tunnel sync secret from environment variable or DB SystemSetting.
 * Returns null if no secret is configured (fail-closed).
 */
export async function getExpectedTunnelSecret(): Promise<string | null> {
  const envSecret = (process.env.AI_TUNNEL_SECRET || "").trim();
  if (envSecret) return envSecret;

  try {
    const row = await prisma.systemSetting.findUnique({
      where: { key: AI_TUNNEL_SECRET_SETTING_KEY },
      select: { value: true },
    });
    const dbSecret = (row?.value || "").trim();
    return dbSecret || null;
  } catch {
    return null;
  }
}

/**
 * Constant-time verification of the incoming Termux tunnel sync secret.
 */
export function verifyTunnelSecretMatch(provided: string | null | undefined, expected: string | null): boolean {
  const cleanProvided = (provided || "").trim();
  if (!cleanProvided || !expected) return false;

  const bufA = Buffer.from(cleanProvided, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length) return false;

  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Generates a high-entropy 32-character hex token for Termux X-Tunnel-Secret authentication.
 */
export function generateTunnelSecretToken(): string {
  return crypto.randomBytes(16).toString("hex");
}
