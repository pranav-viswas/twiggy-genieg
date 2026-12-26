import { z } from "zod";
import { citySchema, userDietSchema } from "@twiggy/shared";

const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());

export const registerAccountSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: emailSchema,
  password: z.string().min(12).max(128),
  address: z.string().trim().min(5).max(300),
  diet: userDietSchema,
  allergens: z.array(z.string().trim().min(1).max(64).transform((value) => value.toLowerCase())).max(20).default([]),
  city: citySchema,
  budget: z.number().positive().finite().optional(),
}).strict();

export const loginAccountSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
}).strict();

export type RegisterAccountInput = z.infer<typeof registerAccountSchema>;
export type LoginAccountInput = z.infer<typeof loginAccountSchema>;
