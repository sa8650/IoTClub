import { z } from "zod";
import { isArea, isDistrict } from "../../shared/locations";
import type { Ctx } from "../env";
import { AppError } from "./errors";

export { z };

/** Parses a JSON body and reports problems per field. */
export async function readBody<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "The request could not be read.");
  }
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  // Schema messages are written for people; the library's own defaults ("Invalid option: ...") are not.
  for (const issue of result.error.issues) fields[issue.path.join(".") || "form"] ??= issue.message.startsWith("Invalid option") ? "Choose one of the listed options." : issue.message.startsWith("Invalid input") ? "This field is missing or not valid." : issue.message;
  throw new AppError(422, "VALIDATION", Object.values(fields)[0] ?? "Check the form and try again.", { fields });
}

export const text = (label: string, min: number, max: number) =>
  z.string({ error: `${label} is required.` }).trim().min(min, min > 1 ? `${label} must be at least ${min} characters.` : `${label} is required.`).max(max, `${label} must be at most ${max} characters.`);
export const optionalText = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters.`).optional().default("");
export const email = z.string({ error: "Email is required." }).trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address."));
export const password = z.string({ error: "Password is required." }).min(10, "Use at least 10 characters.").max(128, "Use at most 128 characters.")
  .refine((v) => /[a-z]/i.test(v) && /[^a-z]/i.test(v), "Include letters and at least one number or symbol.");
export const otp = z.string({ error: "Enter the six-digit code." }).trim().regex(/^\d{6}$/, "Enter the six-digit code.");

/** Bangladeshi mobile numbers, normalised to 01XXXXXXXXX. */
export const phone = z.string({ error: "Mobile number is required." }).trim()
  .transform((v) => v.replace(/[\s-]/g, "").replace(/^(\+?88)(?=01)/, ""))
  .pipe(z.string().regex(/^01[3-9]\d{8}$/, "Enter an 11-digit mobile number, for example 01712345678."));
export const optionalPhone = z.union([z.literal(""), phone]).optional().default("");
export const optionalEmail = z.union([z.literal(""), email]).optional().default("");
export const optionalUrl = z.union([z.literal(""), z.string().trim().max(500).pipe(z.url({ protocol: /^https?$/, error: "Enter a full link starting with https://." }))]).optional().default("");

export const district = z.string({ error: "Choose a district." }).refine(isDistrict, "Choose a district from the list.");
export const deliveryAddress = z.object({
  fullName: text("Full name", 2, 100),
  phone,
  addressLine: text("Address", 5, 300),
  district,
  area: text("City or upazila", 1, 60),
  postalCode: z.union([z.literal(""), z.string().trim().regex(/^\d{4}$/, "Postal codes have 4 digits.")]).optional().default(""),
  instructions: optionalText(300),
}).refine((a) => isArea(a.district, a.area), { path: ["area"], message: "Choose a city or upazila in this district." });

export const id = z.string().trim().min(3).max(60);
export const minor = z.number().int("Enter a valid amount.").min(0).max(10_000_000_00);
export const dateMs = z.number().int().positive().nullable().optional().default(null);
