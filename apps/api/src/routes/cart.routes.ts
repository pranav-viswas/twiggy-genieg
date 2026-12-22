import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAuth } from "../plugins/auth.js";
import {
  addToCartBodySchema,
  dishIdParamsSchema,
  updateCartItemBodySchema,
} from "../schemas/rest.schemas.js";
import type { CartService } from "../services/index.js";

export function registerCartRoutes(
  app: FastifyInstance,
  cartService: CartService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: "/api/cart",
    preHandler: bearerAuth,
    handler: async (request) => {
      const auth = requireAuth(request);
      return cartService.viewCart(auth);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/cart/items",
    preHandler: bearerAuth,
    schema: {
      body: addToCartBodySchema,
    },
    handler: async (request, reply) => {
      const auth = requireAuth(request);
      const cart = await cartService.addToCart(auth, request.body);
      reply.code(200).send(cart);
    },
  });

  typed.route({
    method: "PATCH",
    url: "/api/cart/items/:dishId",
    preHandler: bearerAuth,
    schema: {
      params: dishIdParamsSchema,
      body: updateCartItemBodySchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      return cartService.updateItemQuantity(auth, request.params.dishId, request.body.quantity);
    },
  });

  typed.route({
    method: "DELETE",
    url: "/api/cart/items/:dishId",
    preHandler: bearerAuth,
    schema: {
      params: dishIdParamsSchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      return cartService.removeFromCart(auth, request.params.dishId);
    },
  });

  typed.route({
    method: "DELETE",
    url: "/api/cart",
    preHandler: bearerAuth,
    handler: async (request) => {
      const auth = requireAuth(request);
      return cartService.clearCart(auth);
    },
  });
}
