import { randomBytes, scryptSync, timingSafeEqual } from "crypto";

const SCRYPT_PREFIX = "scrypt$";

/**
 * Generates a salted scrypt hash formatted as: scrypt$<saltHex>$<hashHex>
 */
export function hashPassword(plainPassword: string): string {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = scryptSync(plainPassword, salt, 64).toString("hex");
  return `${SCRYPT_PREFIX}${salt}$${derivedKey}`;
}

/**
 * Constant-time string comparison for fixed secrets or legacy strings.
 */
export function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a plaintext password against a stored scrypt hash or legacy plaintext.
 * Returns whether the password is valid and whether the stored hash should be upgraded.
 */
export function verifyPassword(
  plainPassword: string,
  storedPassword: string | null | undefined
): { valid: boolean; needsRehash: boolean } {
  if (!storedPassword) {
    return { valid: false, needsRehash: false };
  }

  if (storedPassword.startsWith(SCRYPT_PREFIX)) {
    const parts = storedPassword.split("$");
    if (parts.length !== 3) {
      return { valid: false, needsRehash: false };
    }
    const [, salt, hashHex] = parts;
    try {
      const derived = scryptSync(plainPassword, salt, 64);
      const expected = Buffer.from(hashHex, "hex");
      if (derived.length !== expected.length) {
        return { valid: false, needsRehash: false };
      }
      return {
        valid: timingSafeEqual(derived, expected),
        needsRehash: false,
      };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy plaintext compatibility: upgrade transparently on successful login
  return {
    valid: safeCompareStrings(plainPassword, storedPassword),
    needsRehash: true,
  };
}
