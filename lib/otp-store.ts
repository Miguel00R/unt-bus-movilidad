import { createHash, randomInt, timingSafeEqual } from "crypto";
import prisma from "@/lib/prisma";

const OTP_STORE_ID = "otp_codes";
const MAX_ATTEMPTS = 5;

interface OtpEntry {
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

type OtpMap = Record<string, OtpEntry>;

function hashOtp(email: string, code: string): string {
  return createHash("sha256")
    .update(`${email.trim().toLowerCase()}:${code.trim()}`)
    .digest("hex");
}

function pruneExpired(map: OtpMap, now: number): OtpMap {
  const cleaned: OtpMap = {};
  for (const [key, entry] of Object.entries(map)) {
    if (entry && typeof entry.expiresAt === "number" && entry.expiresAt > now) {
      cleaned[key] = entry;
    }
  }
  return cleaned;
}

async function loadOtpMap(): Promise<OtpMap> {
  const record = await prisma.systemStore.findUnique({
    where: { id: OTP_STORE_ID },
  });
  if (record && record.data && typeof record.data === "object" && !Array.isArray(record.data)) {
    return pruneExpired(record.data as unknown as OtpMap, Date.now());
  }
  return {};
}

async function saveOtpMap(map: OtpMap): Promise<void> {
  await prisma.systemStore.upsert({
    where: { id: OTP_STORE_ID },
    update: { data: map as any },
    create: { id: OTP_STORE_ID, data: map as any },
  });
}

/**
 * Generates a cryptographically random 6-digit OTP code.
 */
export function generateSecureOtp(): string {
  return randomInt(100000, 1000000).toString();
}

/**
 * Stores a hashed OTP code with expiration in PostgreSQL.
 */
export async function storeOtpCode(email: string, code: string, ttlMs = 10 * 60 * 1000): Promise<number> {
  const normalized = email.trim().toLowerCase();
  const expiresAt = Date.now() + ttlMs;
  const map = await loadOtpMap();
  map[normalized] = {
    codeHash: hashOtp(normalized, code),
    expiresAt,
    attempts: 0,
  };
  await saveOtpMap(map);
  return expiresAt;
}

/**
 * Verifies an OTP code on the server side, enforces expiration and max attempts,
 * and consumes it on success so it cannot be reused.
 */
export async function verifyAndConsumeOtp(
  email: string,
  code: string
): Promise<{ valid: boolean; error?: string }> {
  const normalized = email.trim().toLowerCase();
  const cleanCode = code.trim();
  const map = await loadOtpMap();
  const entry = map[normalized];

  if (!entry) {
    return {
      valid: false,
      error: "No hay un código de verificación activo o ya expiró. Solicite uno nuevo.",
    };
  }

  if (Date.now() > entry.expiresAt) {
    delete map[normalized];
    await saveOtpMap(map);
    return {
      valid: false,
      error: "El código de verificación ha expirado (10 minutos). Solicite uno nuevo.",
    };
  }

  const expectedBuf = Buffer.from(entry.codeHash, "hex");
  const candidateBuf = Buffer.from(hashOtp(normalized, cleanCode), "hex");
  const matches =
    expectedBuf.length === candidateBuf.length && timingSafeEqual(expectedBuf, candidateBuf);

  if (!matches) {
    entry.attempts = (entry.attempts || 0) + 1;
    if (entry.attempts >= MAX_ATTEMPTS) {
      delete map[normalized];
      await saveOtpMap(map);
      return {
        valid: false,
        error: "Demasiados intentos fallidos. Solicite un nuevo código de confirmación.",
      };
    }
    map[normalized] = entry;
    await saveOtpMap(map);
    return {
      valid: false,
      error: "El código de verificación de 6 dígitos es incorrecto.",
    };
  }

  // Single-use: consume OTP upon verification
  delete map[normalized];
  await saveOtpMap(map);
  return { valid: true };
}
