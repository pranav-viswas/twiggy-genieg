import { z } from "zod";
import { citySchema, userDietSchema } from "@twiggy/shared";

const booleanQuerySchema = z
  .enum(["true", "false"])
  .transform((val) => val === "true");

export const registerAccountBodySchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(10).max(128),
  address: z.string().trim().min(5).max(300),
  diet: userDietSchema,
  allergens: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
  city: citySchema,
  budget: z.number().positive().finite().optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
}).strict().refine((value) => (value.lat === undefined) === (value.lng === undefined), {
  message: "Both lat and lng must be provided together.",
});

export const loginAccountBodySchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
}).strict();

export const searchRestaurantsQuerySchema = z.object({
  city: citySchema.optional(),
  cuisine: z.string().trim().min(1).max(64).optional(),
  query: z.string().trim().min(1).max(120).optional(),
  exactName: booleanQuerySchema.optional(),
  onlyOpen: booleanQuerySchema.optional(),
  minSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
  maxSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
  maxBudgetRupees: z.coerce.number().positive().finite().optional(),
  maxEtaMinutes: z.coerce.number().int().positive().max(240).optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  priceBand: z.coerce.number().int().min(1).max(3).optional(),
  vegType: z.enum(["veg", "egg", "nonveg"]).optional(),
  lat: z.coerce.number().finite().min(-90).max(90).optional(),
  lng: z.coerce.number().finite().min(-180).max(180).optional(),
});

export const restaurantIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const menuQuerySchema = z.object({
  maxBudgetRupees: z.coerce.number().positive().finite().optional(),
  lat: z.coerce.number().finite().min(-90).max(90).optional(),
  lng: z.coerce.number().finite().min(-180).max(180).optional(),
});

export const addToCartBodySchema = z.object({
  dishId: z.string().trim().min(1).max(64),
  quantity: z.number().int().min(1).max(50),
  replaceCart: z.boolean().optional(),
  setQuantity: z.boolean().optional(),
  remove: z.boolean().optional(),
});

export const dishIdParamsSchema = z.object({
  dishId: z.string().trim().min(1).max(64),
});

export const updateCartItemBodySchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export const approveHighValueParamsSchema = z.object({
  confirmationId: z.string().trim().min(1).max(128),
});

export const approveHighValueBodySchema = z.object({
  expectedCartVersion: z.number().int().positive(),
  expectedTotalPaise: z.number().int().positive(),
  method: z.string().trim().min(1).max(64).optional(),
});

export const placeOrderBodySchema = z.object({
  confirmationId: z.string().trim().min(1).max(128),
  idempotencyKey: z.string().trim().min(1).max(128),
  highValueApprovalToken: z.string().trim().min(1).max(256).optional(),
}).strict();

export const orderIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

export const cancelOrderBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .optional();
