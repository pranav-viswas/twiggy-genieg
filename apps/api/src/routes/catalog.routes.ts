import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAuth } from "../plugins/auth.js";
import {
  menuQuerySchema,
  restaurantIdParamsSchema,
  searchRestaurantsQuerySchema,
} from "../schemas/rest.schemas.js";
import { DomainError, type CatalogService } from "../services/index.js";

function parseOptionalCoords(lat?: number, lng?: number): { lat: number; lng: number } | undefined {
  if (lat === undefined && lng === undefined) return undefined;
  if (lat === undefined || lng === undefined) {
    throw new DomainError("VALIDATION_ERROR", "Both lat and lng must be provided together.", 400);
  }
  return { lat, lng };
}

export function registerCatalogRoutes(
  app: FastifyInstance,
  catalogService: CatalogService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: "/api/restaurants",
    preHandler: bearerAuth,
    schema: {
      querystring: searchRestaurantsQuerySchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      const q = request.query;
      return catalogService.searchRestaurants(auth, {
        city: q.city,
        cuisine: q.cuisine,
        query: q.query,
        exactName: q.exactName,
        onlyOpen: q.onlyOpen,
        minSpiceLevel: q.minSpiceLevel,
        maxSpiceLevel: q.maxSpiceLevel,
        maxBudgetRupees: q.maxBudgetRupees,
        maxEtaMinutes: q.maxEtaMinutes,
        minRating: q.minRating,
        priceBand: q.priceBand,
        vegType: q.vegType,
        userCoords: parseOptionalCoords(q.lat, q.lng),
      });
    },
  });

  typed.route({
    method: "GET",
    url: "/api/restaurants/:id/menu",
    preHandler: bearerAuth,
    schema: {
      params: restaurantIdParamsSchema,
      querystring: menuQuerySchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      const q = request.query;
      return catalogService.getMenu(auth, request.params.id, {
        maxBudgetRupees: q.maxBudgetRupees,
        userCoords: parseOptionalCoords(q.lat, q.lng),
      });
    },
  });
}
