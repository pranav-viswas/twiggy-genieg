import {
  calculateOrderPricing,
  checkDishSafety,
  estimateDeliveryEta,
  isWithinBudget,
  paiseToRupees,
  type PriceBreakdown,
  type SupportedCity,
} from "@twiggy/shared";
import type { Prisma, PrismaClient } from "@twiggy/db";
import { DomainError } from "./errors.js";
import { systemClock, type AuthContext, type ClockFn } from "./types.js";

export interface CartServiceOptions {
  clock?: ClockFn;
}

export interface AddToCartInput {
  dishId: string;
  quantity: number;
  /** If true, clears items from a previous restaurant before adding this dish. */
  replaceCart?: boolean;
  /** Existing same-restaurant cart dish to atomically replace; its quantity is preserved. */
  replaceDishId?: string;
}

export interface CartItemDto {
  id: string;
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  unitPriceRupees: number;
  lineTotalPaise: number;
  spiceLevel: number;
  vegType: string;
  isJainFriendly: boolean;
  allergens: string[];
  allergenInfoStatus: string;
  prepMinutes: number;
  isAvailable: boolean;
  safety: { safe: boolean; reasons: string[] };
}

export interface CartViewDto {
  cartId: string;
  userId: string;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    isOpen: boolean;
    openHours: string;
  } | null;
  items: CartItemDto[];
  pricing: PriceBreakdown;
  etaMinutes: number | null;
  withinBudget: boolean;
  warnings: string[];
}

export class CartService {
  private readonly clock: ClockFn;

  constructor(
    private readonly db: PrismaClient,
    options: CartServiceOptions = {},
  ) {
    this.clock = options.clock ?? systemClock;
  }

  private async invalidateActiveConfirmations(
    tx: Prisma.TransactionClient,
    userId: string,
    cartId: string,
  ): Promise<void> {
    await tx.orderConfirmation.updateMany({
      where: {
        userId,
        cartId,
        consumedAt: null,
        invalidatedAt: null,
      },
      data: {
        invalidatedAt: this.clock(),
      },
    });
  }

  private async loadAndBuildCartView(auth: AuthContext, cartId?: string): Promise<CartViewDto> {
    const cart = cartId
      ? await this.db.cart.findFirst({
          where: { id: cartId, userId: auth.userId },
          include: {
            restaurant: true,
            items: {
              include: { dish: true },
              orderBy: { dishId: "asc" },
            },
          },
        })
      : await this.db.cart.findUnique({
          where: { userId: auth.userId },
          include: {
            restaurant: true,
            items: {
              include: { dish: true },
              orderBy: { dishId: "asc" },
            },
          },
        });

    if (!cart) {
      const created = await this.db.cart.create({
        data: { userId: auth.userId, version: 1 },
        include: {
          restaurant: true,
          items: { include: { dish: true } },
        },
      });
      return this.formatCartView(auth, created);
    }

    return this.formatCartView(auth, cart);
  }

  private formatCartView(
    auth: AuthContext,
    cart: {
      id: string;
      userId: string;
      version: number;
      restaurant: {
        id: string;
        name: string;
        city: string;
        isOpen: boolean;
        openHours: string;
        lat: number;
        lng: number;
      } | null;
      items: Array<{
        id: string;
        dishId: string;
        quantity: number;
        dish: {
          id: string;
          name: string;
          pricePaise: number;
          spiceLevel: number;
          vegType: "veg" | "egg" | "nonveg";
          isJainFriendly: boolean;
          allergens: string[];
          allergenInfoStatus: "COMPLETE" | "MISSING" | "UNKNOWN";
          prepMinutes: number;
          isAvailable: boolean;
        };
      }>;
    },
  ): CartViewDto {
    const warnings: string[] = [];

    if (cart.restaurant && !cart.restaurant.isOpen) {
      warnings.push(`Restaurant "${cart.restaurant.name}" is currently closed.`);
    }

    const items: CartItemDto[] = cart.items.map((item) => {
      const safety = checkDishSafety(
        { diet: auth.profile.diet, allergens: auth.profile.allergens },
        {
          name: item.dish.name,
          vegType: item.dish.vegType,
          isJainFriendly: item.dish.isJainFriendly,
          allergens: item.dish.allergens,
          allergenInfoStatus: item.dish.allergenInfoStatus,
        },
      );
      if (!item.dish.isAvailable) {
        warnings.push(`Dish "${item.dish.name}" is currently unavailable.`);
      }
      if (!safety.safe) {
        warnings.push(...safety.reasons);
      }

      return {
        id: item.id,
        dishId: item.dish.id,
        name: item.dish.name,
        quantity: item.quantity,
        unitPricePaise: item.dish.pricePaise,
        unitPriceRupees: paiseToRupees(item.dish.pricePaise),
        lineTotalPaise: item.dish.pricePaise * item.quantity,
        spiceLevel: item.dish.spiceLevel,
        vegType: item.dish.vegType,
        isJainFriendly: item.dish.isJainFriendly,
        allergens: item.dish.allergens,
        allergenInfoStatus: item.dish.allergenInfoStatus,
        prepMinutes: item.dish.prepMinutes,
        isAvailable: item.dish.isAvailable,
        safety,
      };
    });

    const pricing = calculateOrderPricing(
      items.map((item) => ({ unitPricePaise: item.unitPricePaise, quantity: item.quantity })),
    );

    let etaMinutes: number | null = null;
    if (cart.restaurant && items.length > 0) {
      const maxPrep = Math.max(...items.map((i) => i.prepMinutes));
      const userCoords =
        auth.profile.lat !== null && auth.profile.lng !== null
          ? { lat: auth.profile.lat, lng: auth.profile.lng }
          : undefined;
      etaMinutes = estimateDeliveryEta({
        prepMinutes: maxPrep,
        restaurantCoords: { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
        userCoords,
        city: cart.restaurant.city as SupportedCity,
      }).totalEtaMinutes;
    }

    const withinBudget =
      auth.profile.budgetPaise === null || items.length === 0
        ? true
        : isWithinBudget(pricing.totalPaise, paiseToRupees(auth.profile.budgetPaise));

    if (!withinBudget && auth.profile.budgetPaise !== null) {
      warnings.push(
        `Final payable total (₹${paiseToRupees(pricing.totalPaise)}) exceeds profile budget (₹${paiseToRupees(auth.profile.budgetPaise)}) including ₹30 delivery fee.`,
      );
    }

    if (pricing.requiresHighValueApproval) {
      warnings.push("Order exceeds ₹2,000 and requires explicit user approval before placement.");
    }

    return {
      cartId: cart.id,
      userId: cart.userId,
      version: cart.version,
      restaurant: cart.restaurant
        ? {
            id: cart.restaurant.id,
            name: cart.restaurant.name,
            city: cart.restaurant.city,
            isOpen: cart.restaurant.isOpen,
            openHours: cart.restaurant.openHours,
          }
        : null,
      items,
      pricing,
      etaMinutes,
      withinBudget,
      warnings,
    };
  }

  /** Returns the authenticated user's cart (creating an empty cart if needed). */
  async viewCart(auth: AuthContext): Promise<CartViewDto> {
    return this.loadAndBuildCartView(auth);
  }

  /**
   * Adds a dish to the authenticated user's cart with full safety, open-status,
   * single-restaurant, versioning, and confirmation-invalidation checks.
   */
  async addToCart(auth: AuthContext, input: AddToCartInput): Promise<CartViewDto> {
    if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > 50) {
      throw new DomainError("VALIDATION_ERROR", "quantity must be an integer between 1 and 50.", 400);
    }

    const cartId = await this.db.$transaction(async (tx) => {
      const dish = await tx.dish.findUnique({
        where: { id: input.dishId },
        include: { restaurant: true },
      });

      if (!dish) {
        throw new DomainError("NOT_FOUND", `Dish "${input.dishId}" was not found.`, 404);
      }

      if (!dish.restaurant.isOpen) {
        throw new DomainError(
          "RESTAURANT_CLOSED",
          `Restaurant "${dish.restaurant.name}" is currently closed and cannot accept orders.`,
          409,
        );
      }

      if (!dish.isAvailable) {
        throw new DomainError(
          "CONFLICT",
          `Dish "${dish.name}" is currently unavailable.`,
          409,
        );
      }

      const safety = checkDishSafety(
        { diet: auth.profile.diet, allergens: auth.profile.allergens },
        {
          name: dish.name,
          vegType: dish.vegType,
          isJainFriendly: dish.isJainFriendly,
          allergens: dish.allergens,
          allergenInfoStatus: dish.allergenInfoStatus,
        },
      );
      if (!safety.safe) {
        throw new DomainError(
          "SAFETY_VIOLATION",
          safety.reasons.join(" "),
          422,
          { reasons: safety.reasons, dishId: dish.id },
        );
      }

      let cart = await tx.cart.findUnique({
        where: { userId: auth.userId },
        include: { items: true },
      });

      if (!cart) {
        cart = await tx.cart.create({
          data: { userId: auth.userId, restaurantId: dish.restaurantId, version: 1 },
          include: { items: true },
        });
      }

      let quantityToAdd = input.quantity;
      if (input.replaceDishId) {
        if (input.replaceDishId === dish.id) {
          throw new DomainError(
            "VALIDATION_ERROR",
            "replaceDishId must identify a different dish already in the cart.",
            400,
          );
        }
        const replacedItem = cart.items.find((item) => item.dishId === input.replaceDishId);
        if (!replacedItem) {
          throw new DomainError(
            "NOT_FOUND",
            `Dish "${input.replaceDishId}" is not in your cart; no items were changed.`,
            404,
          );
        }
        if (cart.restaurantId !== dish.restaurantId) {
          throw new DomainError(
            "CROSS_RESTAURANT_CONFLICT",
            "A dish can only be swapped for another dish from the same restaurant. Use the explicit cart replacement flow to change restaurants.",
            409,
          );
        }
        quantityToAdd = replacedItem.quantity;
        await tx.cartItem.delete({ where: { id: replacedItem.id } });
      } else if (
        cart.restaurantId !== null &&
        cart.restaurantId !== dish.restaurantId &&
        cart.items.length > 0
      ) {
        if (!input.replaceCart) {
          throw new DomainError(
            "CROSS_RESTAURANT_CONFLICT",
            "Cart already contains items from a different restaurant. Clear cart or pass replaceCart: true.",
            409,
            { currentRestaurantId: cart.restaurantId, requestedRestaurantId: dish.restaurantId },
          );
        }
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      }

      const existingItem = await tx.cartItem.findUnique({
        where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
      });

      if (existingItem) {
        await tx.cartItem.update({
          where: { id: existingItem.id },
          data: { quantity: existingItem.quantity + quantityToAdd },
        });
      } else {
        await tx.cartItem.create({
          data: {
            cartId: cart.id,
            dishId: dish.id,
            quantity: quantityToAdd,
          },
        });
      }

      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: dish.restaurantId,
          version: { increment: 1 },
        },
      });

      await this.invalidateActiveConfirmations(tx, auth.userId, cart.id);
      return cart.id;
    });

    return this.loadAndBuildCartView(auth, cartId);
  }

  /** Updates item quantity (or removes if 0), increments cart version, invalidates confirmations. */
  async updateItemQuantity(
    auth: AuthContext,
    dishId: string,
    quantity: number,
  ): Promise<CartViewDto> {
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
      throw new DomainError("VALIDATION_ERROR", "quantity must be an integer between 0 and 50.", 400);
    }

    const cartId = await this.db.$transaction(async (tx) => {
      const cart = await tx.cart.findUnique({
        where: { userId: auth.userId },
        include: { items: true },
      });
      if (!cart) {
        throw new DomainError("NOT_FOUND", "Cart item not found.", 404);
      }

      const existing = cart.items.find((i) => i.dishId === dishId);
      if (!existing) {
        throw new DomainError("NOT_FOUND", `Dish "${dishId}" is not in your cart.`, 404);
      }

      if (quantity === 0) {
        await tx.cartItem.delete({ where: { id: existing.id } });
      } else {
        await tx.cartItem.update({
          where: { id: existing.id },
          data: { quantity },
        });
      }

      const remaining = await tx.cartItem.count({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: remaining === 0 ? null : cart.restaurantId,
          version: { increment: 1 },
        },
      });

      await this.invalidateActiveConfirmations(tx, auth.userId, cart.id);
      return cart.id;
    });

    return this.loadAndBuildCartView(auth, cartId);
  }

  /** Removes a dish from the authenticated user's cart. */
  async removeFromCart(auth: AuthContext, dishId: string): Promise<CartViewDto> {
    return this.updateItemQuantity(auth, dishId, 0);
  }

  /** Empties the authenticated user's cart, bumps version, invalidates confirmations. */
  async clearCart(auth: AuthContext): Promise<CartViewDto> {
    const cartId = await this.db.$transaction(async (tx) => {
      let cart = await tx.cart.findUnique({ where: { userId: auth.userId } });
      if (!cart) {
        cart = await tx.cart.create({ data: { userId: auth.userId, version: 1 } });
        return cart.id;
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: null,
          version: { increment: 1 },
        },
      });

      await this.invalidateActiveConfirmations(tx, auth.userId, cart.id);
      return cart.id;
    });

    return this.loadAndBuildCartView(auth, cartId);
  }
}
