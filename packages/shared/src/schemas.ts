import { z } from "zod";
import { SUPPORTED_CITIES, USER_DIETS, DISH_VEG_TYPES } from "./constants.js";

/** Environment variable schema used by API/scripts to fail fast on misconfiguration. */
export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().default("0.0.0.0"),
  API_PUBLIC_URL: z.string().url().default("http://localhost:4000"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  APPROVAL_SECRET: z.string().min(16).default("dev-only-change-me-in-production"),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  ORDER_CONFIRMATION_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  DATASET_DIR: z.string().default("data/extracted/twiggy_genie_v1"),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const userDietSchema = z.enum(USER_DIETS);
export const dishVegTypeSchema = z.enum(DISH_VEG_TYPES);
export const citySchema = z.enum(SUPPORTED_CITIES);

/** Critical evaluation API payload: POST /api/eval/token */
export const evalTokenRequestSchema = z.object({
  diet: userDietSchema,
  allergens: z
    .array(z.string().trim().min(1).max(64))
    .default([])
    .transform((list) => [...new Set(list.map((a) => a.toLowerCase()))]),
  city: citySchema,
  budget: z.number().positive().finite().optional(),
});

export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;

export const evalTokenResponseSchema = z.object({
  token: z.string().min(1),
});

export type EvalTokenResponse = z.infer<typeof evalTokenResponseSchema>;

/** Dataset validation schemas (preserving exact raw dataset values, including spice 0–5). */
export const rawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: citySchema,
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const rawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: dishVegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().trim().min(1)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5),
});

export const rawIntentSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: userDietSchema,
    allergens: z.array(z.string().trim().min(1)),
    city: citySchema,
    budget: z.number().positive().optional(),
  }),
  text: z.string().min(1),
  expect: z.record(z.string(), z.unknown()),
});

/** Standard password-based customer account creation (separate from isolated eval users). */
export const accountRegistrationSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  address: z.string().trim().min(5).max(300),
  diet: userDietSchema,
  allergens: z
    .array(z.string().trim().min(1).max(64))
    .default([])
    .transform((list) => [...new Set(list.map((value) => value.toLowerCase()))]),
  city: citySchema,
  budget: z.number().positive().finite().optional(),
}).strict();

export type AccountRegistration = z.infer<typeof accountRegistrationSchema>;

export const accountLoginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
}).strict();

export type AccountLogin = z.infer<typeof accountLoginSchema>;
