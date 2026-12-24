import type { Ctx } from "../env";
import { keyedHash, newId, safeEqualText, sixDigitCode } from "../lib/crypto";
import { sendEmail, templates } from "../lib/email";
import { AppError, notConfigured } from "../lib/errors";

export type OtpPurpose = "verify_email" | "reset_password";
export const OTP_MINUTES = 10;
const MAX_ATTEMPTS = 5;

const codeHash = (c: Ctx, purpose: OtpPurpose, otpId: string, code: string) => keyedHash(c.env, `otp:${purpose}`, `${otpId}:${code}`);

/** Replaces any earlier code, stores only a keyed hash and emails the new one. */
export async function issueOtp(c: Ctx, user: { id: string; email: string; full_name: string }, purpose: OtpPurpose): Promise<void> {
  const { db } = c.var;
  const code = sixDigitCode();
  const otpId = newId("otp");
  const now = Date.now();
  await db.batch([
    db.stmt("UPDATE email_otps SET consumed_at = ? WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL", now, user.id, purpose),
    db.stmt(
      "INSERT INTO email_otps (id, user_id, purpose, code_hash, max_attempts, expires_at, created_at) VALUES (?,?,?,?,?,?,?)",
      otpId, user.id, purpose, await codeHash(c, purpose, otpId, code), MAX_ATTEMPTS, now + OTP_MINUTES * 60_000, now,
    ),
  ]);
  const template = purpose === "verify_email" ? "verifyEmail" : "resetPassword";
  const problem = await sendEmail(c, user.email, user.full_name, template, templates[template](user.full_name, code, OTP_MINUTES));
  if (problem) throw notConfigured("We could not send the email just now. Try again shortly or contact support.");
}

/** Counts the attempt before comparing, so parallel guesses cannot exceed the limit. Codes work once. */
export async function consumeOtp(c: Ctx, userId: string | null, purpose: OtpPurpose, code: string): Promise<string> {
  const { db } = c.var;
  const invalid = () => new AppError(400, "OTP_INVALID", "That code is not correct. Check the latest email and try again.");
  if (!userId) throw invalid();
  const latest = await db.one<{ id: string; attempts: number; max_attempts: number; expires_at: number }>(
    "SELECT id, attempts, max_attempts, expires_at FROM email_otps WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
    userId, purpose,
  );
  if (!latest) throw invalid();
  const now = Date.now();
  if (latest.expires_at <= now) throw new AppError(400, "OTP_EXPIRED", "That code has expired. Request a new one.");
  const counted = await db.one<{ attempts: number; code_hash: string }>(
    "UPDATE email_otps SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL AND attempts < max_attempts AND expires_at > ? RETURNING attempts, code_hash",
    latest.id, now,
  );
  if (!counted) throw new AppError(400, "OTP_LOCKED", "Too many incorrect codes. Request a new one.");
  if (!safeEqualText(counted.code_hash, await codeHash(c, purpose, latest.id, code))) {
    const left = latest.max_attempts - counted.attempts;
    throw new AppError(400, left > 0 ? "OTP_INVALID" : "OTP_LOCKED", left > 0 ? `That code is not correct. ${left} ${left === 1 ? "attempt" : "attempts"} left.` : "Too many incorrect codes. Request a new one.");
  }
  if ((await db.run("UPDATE email_otps SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL", now, latest.id)) !== 1) throw invalid();
  return latest.id;
}
