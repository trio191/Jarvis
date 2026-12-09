import { z } from "zod";

const text = (max: number) => z.string().trim().max(max);

export const signupSchema = z.object({
  name: text(80).min(2, "Enter your name"),
  businessName: text(80).min(2, "Enter your business name"),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters").max(100),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});

export const trainingSchema = z.object({
  name: text(80).min(2, "Business name is required"),
  description: text(3000),
  location: text(300),
  hours: text(300),
  tone: z.enum(["friendly", "professional", "casual", "formal"]),
  language: z.enum(["auto", "english", "urdu", "roman_urdu"]),
  instructions: text(4000),
  dos: text(2000),
  donts: text(2000),
  greeting: text(500),
  fallbackMessage: text(500).min(2, "Fallback message is required"),
});

export const faqSchema = z.object({
  question: text(500).min(2, "Question is required"),
  answer: text(2000).min(1, "Answer is required"),
});

export const productSchema = z.object({
  name: text(150).min(1, "Product name is required"),
  price: text(60),
  description: text(1000),
});

export const settingsSchema = z.object({
  botEnabled: z.boolean(),
  escalationPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^\d]/g, ""))
    .refine((v) => v === "" || (v.length >= 10 && v.length <= 15), "Use full number with country code, e.g. 923001234567"),
  takeoverMinutes: z.coerce.number().int().min(1).max(1440),
});

// ~30 MB of base64 in total: voice notes, photos and a few video frames.
const MAX_MEDIA_BASE64 = 40_000_000;

export const incomingSchema = z.object({
  businessId: z.string().uuid(),
  from: z.string().min(3).max(200),
  name: z.string().max(200).optional(),
  text: z.string().max(4000).default(""),
  media: z
    .object({
      type: z.enum(["voice", "audio", "image", "video"]),
      caption: z.string().max(4000).optional(),
      attachments: z
        .array(z.object({ kind: z.enum(["audio", "image"]), mimeType: z.string().max(100), data: z.string().min(1) }))
        .min(1)
        .max(4)
        .refine((a) => a.reduce((n, x) => n + x.data.length, 0) <= MAX_MEDIA_BASE64, "Media is too large"),
    })
    .optional(),
});

export const ownerMessageSchema = z.object({
  businessId: z.string().uuid(),
  to: z.string().min(3).max(200),
  text: z.string().min(1).max(4000),
});

export const chatApiSchema = z.object({
  customerId: z.string().trim().min(1).max(120),
  name: z.string().trim().max(120).optional(),
  message: z.string().trim().min(1).max(4000),
});

export type FormState = { ok?: boolean; error?: string; message?: string } | undefined;

export function firstError(error: z.ZodError) {
  return error.issues[0]?.message ?? "Invalid input";
}
