import { z } from "zod";
import { citySchema } from "@twiggy/shared";

const booleanQuerySchema = z
  .enum(["true", "false"])
  .transform((val) => val === "true");

export const searchRestaurantsQuerySchema = z.object({
  city: citySchema.optional(),
  cuisine: z.string().trim().min(1).max(64).optional(),
  query: z.string().trim().min(1).max(120).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  exactName: booleanQuerySchema.optional(),
  onlyOpen: booleanQuerySchema.optional(),
  minSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
  maxSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
  maxBudgetRupees: z.coerce.number().positive().finite().optional(),
  maxEtaMinutes: z.coerce.number().int().positive().max(240).optional(),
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
  deliveryAddress: z.string().trim().min(1).max(300).optional(),
});

export const orderIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

export const cancelOrderBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .optional();
