import crypto from "node:crypto";
import {
  calculateOrderPricing,
  checkDishSafety,
  estimateDeliveryEta,
  isWithinBudget,
  paiseToRupees,
  type SupportedCity,
} from "@twiggy/shared";
import type { OrderStatus, PrismaClient } from "@twiggy/db";
import { hashToken } from "./auth.service.js";
import { DomainError } from "./errors.js";
import {
  isPrismaUniqueConstraintError,
  systemClock,
  type AuthContext,
  type ClockFn,
} from "./types.js";

export interface OrderServiceOptions {
  approvalSecret: string;
  confirmationTtlMinutes?: number;
  clock?: ClockFn;
}

export interface OrderPreviewDto {
  confirmationId: string;
  cartId: string;
  cartVersion: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
  };
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number;
  withinBudget: boolean;
  requiresHighValueApproval: boolean;
  expiresAt: Date;
}

export interface ApproveHighValueInput {
  confirmationId: string;
  expectedCartVersion: number;
  expectedTotalPaise: number;
  method?: string;
}

export interface PlaceOrderInput {
  confirmationId: string;
  idempotencyKey: string;
  /**
   * Server-issued HMAC approval token returned ONLY by explicit user approval.
   * Note: a plain `highValueApproved: true` boolean is deliberately NOT accepted.
   */
  highValueApprovalToken?: string;
  deliveryAddress?: string;
}

export interface OrderDto {
  id: string;
  userId: string;
  restaurantId: string;
  confirmationId: string;
  idempotencyKey: string;
  status: OrderStatus;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number;
  deliveryAddress: string | null;
  createdAt: Date;
  updatedAt: Date;
  items: Array<{
    dishId: string;
    dishNameSnapshot: string;
    unitPricePaiseSnapshot: number;
    quantity: number;
  }>;
  events: Array<{
    status: OrderStatus;
    note: string | null;
    createdAt: Date;
  }>;
}

const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "PLACED",
  "ACCEPTED",
  "CONFIRMED", // retained for pre-lifecycle legacy orders
  "PREPARING",
]);

const ORDER_LIFECYCLE = [
  { status: "PLACED" as OrderStatus, afterSeconds: 0, note: "Order placed successfully." },
  { status: "ACCEPTED" as OrderStatus, afterSeconds: 5, note: "Restaurant accepted the order." },
  { status: "PREPARING" as OrderStatus, afterSeconds: 10, note: "Restaurant started preparing the order." },
  { status: "OUT_FOR_DELIVERY" as OrderStatus, afterSeconds: 20, note: "Order handed to the delivery partner." },
  { status: "DELIVERED" as OrderStatus, afterSeconds: 30, note: "Order delivered successfully." },
] as const;

/** Computes the deterministic lifecycle state from elapsed time; CANCELLED is terminal. */
function computeSimulatedStatus(status: OrderStatus, createdAt: Date, now: Date): OrderStatus {
  if (status === "CANCELLED" || status === "DELIVERED") return status;
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / 1_000));
  if (elapsedSeconds >= 30) return "DELIVERED";
  if (elapsedSeconds >= 20) return "OUT_FOR_DELIVERY";
  if (elapsedSeconds >= 10) return "PREPARING";
  if (elapsedSeconds >= 5) return "ACCEPTED";
  return "PLACED";
}

function pendingLifecycleEvents(
  createdAt: Date,
  now: Date,
  existingEvents: Array<{ status: OrderStatus }>,
): Array<{ status: OrderStatus; note: string; createdAt: Date }> {
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / 1_000));
  const existing = new Set(existingEvents.map((event) => event.status));
  return ORDER_LIFECYCLE
    .filter((step) => step.afterSeconds <= elapsedSeconds && !existing.has(step.status))
    .map((step) => ({
      status: step.status,
      note: step.note,
      createdAt: new Date(createdAt.getTime() + step.afterSeconds * 1_000),
    }));
}

function safeTimingEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

export class OrderService {
  private readonly approvalSecret: string;
  private readonly confirmationTtlMinutes: number;
  private readonly clock: ClockFn;

  constructor(
    private readonly db: PrismaClient,
    options: OrderServiceOptions,
  ) {
    if (!options.approvalSecret || options.approvalSecret.length < 16) {
      throw new Error("OrderService requires an approvalSecret of at least 16 characters.");
    }
    this.approvalSecret = options.approvalSecret;
    this.confirmationTtlMinutes = options.confirmationTtlMinutes ?? 10;
    this.clock = options.clock ?? systemClock;
  }

  /**
   * Computes a server-bound HMAC token tied strictly to:
   *   (confirmationId, userId, cartVersion, totalPaise)
   * Cannot be forged by an LLM or replayed across another user, cart version, or total.
   */
  public computeHighValueApprovalToken(params: {
    confirmationId: string;
    userId: string;
    cartVersion: number;
    totalPaise: number;
  }): string {
    const payload = `${params.confirmationId}:${params.userId}:${params.cartVersion}:${params.totalPaise}`;
    return crypto.createHmac("sha256", this.approvalSecret).update(payload).digest("hex");
  }

  private formatOrderDto(order: {
    id: string;
    userId: string;
    restaurantId: string;
    confirmationId: string;
    idempotencyKey: string;
    status: OrderStatus;
    subtotalPaise: number;
    deliveryFeePaise: number;
    taxPaise: number;
    totalPaise: number;
    etaMinutes: number;
    deliveryAddress: string | null;
    createdAt: Date;
    updatedAt: Date;
    items: Array<{
      dishId: string;
      dishNameSnapshot: string;
      unitPricePaiseSnapshot: number;
      quantity: number;
    }>;
    events: Array<{
      status: OrderStatus;
      note: string | null;
      createdAt: Date;
    }>;
  }): OrderDto {
    return {
      id: order.id,
      userId: order.userId,
      restaurantId: order.restaurantId,
      confirmationId: order.confirmationId,
      idempotencyKey: order.idempotencyKey,
      status: order.status,
      subtotalPaise: order.subtotalPaise,
      deliveryFeePaise: order.deliveryFeePaise,
      taxPaise: order.taxPaise,
      totalPaise: order.totalPaise,
      totalRupees: paiseToRupees(order.totalPaise),
      etaMinutes: order.etaMinutes,
      deliveryAddress: order.deliveryAddress,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      items: order.items.map((i) => ({
        dishId: i.dishId,
        dishNameSnapshot: i.dishNameSnapshot,
        unitPricePaiseSnapshot: i.unitPricePaiseSnapshot,
        quantity: i.quantity,
      })),
      events: order.events.map((e) => ({
        status: e.status,
        note: e.note,
        createdAt: e.createdAt,
      })),
    };
  }

  /**
   * Revalidates the entire cart server-side, computes authoritative pricing & ETA,
   * invalidates prior confirmations, and creates a new expiring OrderConfirmation.
   */
  async previewOrder(auth: AuthContext): Promise<OrderPreviewDto> {
    const now = this.clock();
    const expiresAt = new Date(now.getTime() + this.confirmationTtlMinutes * 60_000);

    return this.db.$transaction(async (tx) => {
      const cart = await tx.cart.findUnique({
        where: { userId: auth.userId },
        include: {
          restaurant: true,
          items: { include: { dish: true }, orderBy: { dishId: "asc" } },
        },
      });

      if (!cart || !cart.restaurant || cart.items.length === 0) {
        throw new DomainError("EMPTY_CART", "Cart is empty. Add items before previewing.", 400);
      }

      if (!cart.restaurant.isOpen) {
        throw new DomainError(
          "RESTAURANT_CLOSED",
          `Restaurant "${cart.restaurant.name}" is currently closed.`,
          409,
        );
      }

      for (const item of cart.items) {
        if (!item.dish.isAvailable) {
          throw new DomainError(
            "CONFLICT",
            `Dish "${item.dish.name}" is no longer available.`,
            409,
          );
        }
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
        if (!safety.safe) {
          throw new DomainError("SAFETY_VIOLATION", safety.reasons.join(" "), 422, {
            reasons: safety.reasons,
            dishId: item.dish.id,
          });
        }
      }

      const pricing = calculateOrderPricing(
        cart.items.map((i) => ({ unitPricePaise: i.dish.pricePaise, quantity: i.quantity })),
      );
      const maxPrep = Math.max(...cart.items.map((i) => i.dish.prepMinutes));
      const userCoords =
        auth.profile.lat !== null && auth.profile.lng !== null
          ? { lat: auth.profile.lat, lng: auth.profile.lng }
          : undefined;
      const eta = estimateDeliveryEta({
        prepMinutes: maxPrep,
        restaurantCoords: { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
        userCoords,
        city: cart.restaurant.city as SupportedCity,
      });

      // Invalidate any older unconsumed confirmations for this cart.
      await tx.orderConfirmation.updateMany({
        where: {
          userId: auth.userId,
          cartId: cart.id,
          consumedAt: null,
          invalidatedAt: null,
        },
        data: { invalidatedAt: now },
      });

      const confirmation = await tx.orderConfirmation.create({
        data: {
          userId: auth.userId,
          cartId: cart.id,
          cartVersion: cart.version,
          subtotalPaise: pricing.subtotalPaise,
          deliveryFeePaise: pricing.deliveryFeePaise,
          taxPaise: pricing.taxPaise,
          totalPaise: pricing.totalPaise,
          etaMinutes: eta.totalEtaMinutes,
          requiresHighValueApproval: pricing.requiresHighValueApproval,
          expiresAt,
        },
      });

      const withinBudget =
        auth.profile.budgetPaise === null
          ? true
          : isWithinBudget(pricing.totalPaise, paiseToRupees(auth.profile.budgetPaise));

      return {
        confirmationId: confirmation.id,
        cartId: cart.id,
        cartVersion: cart.version,
        restaurant: {
          id: cart.restaurant.id,
          name: cart.restaurant.name,
          city: cart.restaurant.city,
        },
        items: cart.items.map((i) => ({
          dishId: i.dish.id,
          name: i.dish.name,
          quantity: i.quantity,
          unitPricePaise: i.dish.pricePaise,
          lineTotalPaise: i.dish.pricePaise * i.quantity,
        })),
        subtotalPaise: pricing.subtotalPaise,
        deliveryFeePaise: pricing.deliveryFeePaise,
        taxPaise: pricing.taxPaise,
        totalPaise: pricing.totalPaise,
        totalRupees: paiseToRupees(pricing.totalPaise),
        etaMinutes: eta.totalEtaMinutes,
        withinBudget,
        deliveryAddress: auth.profile.address ?? null,
        requiresHighValueApproval: pricing.requiresHighValueApproval,
        expiresAt,
      };
    });
  }

  /**
   * Explicit user approval endpoint for orders > ₹2,000 (Mandatory Correction A).
   * Binds approval cryptographically to (userId, cartVersion, totalPaise, confirmationId).
   * Stores ONLY the SHA-256 hash of the approval token in PostgreSQL.
   */
  async approveHighValueOrder(
    auth: AuthContext,
    input: ApproveHighValueInput,
  ): Promise<{
    confirmationId: string;
    approvalToken: string;
    approvedAt: Date;
    cartVersion: number;
    totalPaise: number;
  }> {
    const now = this.clock();

    return this.db.$transaction(async (tx) => {
      const confirmation = await tx.orderConfirmation.findFirst({
        where: { id: input.confirmationId, userId: auth.userId },
      });

      if (!confirmation) {
        throw new DomainError("CONFIRMATION_INVALID", "Order confirmation not found.", 404);
      }
      if (confirmation.invalidatedAt !== null) {
        throw new DomainError(
          "CONFIRMATION_INVALID",
          "Confirmation was invalidated by a cart change. Please preview again.",
          409,
        );
      }
      if (confirmation.consumedAt !== null) {
        throw new DomainError("CONFIRMATION_CONSUMED", "Confirmation was already used.", 409);
      }
      if (confirmation.expiresAt.getTime() <= now.getTime()) {
        throw new DomainError("CONFIRMATION_EXPIRED", "Confirmation has expired.", 409);
      }
      if (!confirmation.requiresHighValueApproval) {
        throw new DomainError(
          "VALIDATION_ERROR",
          "This order does not require high-value approval.",
          400,
        );
      }

      const cart = await tx.cart.findUnique({ where: { id: confirmation.cartId } });
      if (!cart || cart.version !== confirmation.cartVersion) {
        throw new DomainError(
          "CONFIRMATION_MISMATCH",
          "Cart changed after preview. Please create a new preview before approving.",
          409,
        );
      }

      if (
        input.expectedCartVersion !== confirmation.cartVersion ||
        input.expectedTotalPaise !== confirmation.totalPaise
      ) {
        throw new DomainError(
          "CONFIRMATION_MISMATCH",
          "Approval parameters do not match the previewed cart version or total.",
          409,
        );
      }

      const approvalToken = this.computeHighValueApprovalToken({
        confirmationId: confirmation.id,
        userId: auth.userId,
        cartVersion: confirmation.cartVersion,
        totalPaise: confirmation.totalPaise,
      });

      const updated = await tx.orderConfirmation.updateMany({
        where: {
          id: confirmation.id,
          userId: auth.userId,
          consumedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          highValueApprovedAt: now,
          highValueApprovalMethod: input.method ?? "explicit_user_action",
          highValueApprovalTokenHash: hashToken(approvalToken),
        },
      });

      if (updated.count !== 1) {
        throw new DomainError(
          "CONFIRMATION_INVALID",
          "Confirmation is no longer eligible for approval.",
          409,
        );
      }

      return {
        confirmationId: confirmation.id,
        approvalToken,
        approvedAt: now,
        cartVersion: confirmation.cartVersion,
        totalPaise: confirmation.totalPaise,
      };
    });
  }

  /**
   * Places an order atomically inside a DB transaction with:
   * - Idempotency replay protection (per userId + idempotencyKey)
   * - Confirmation ownership, expiry, invalidation, and single-use consumption checks
   * - Full revalidation of cart version, prices, open status, dish availability, diet & allergens
   * - Fail-closed cryptographic high-value approval check for orders > ₹2,000
   */
  async placeOrder(
    auth: AuthContext,
    input: PlaceOrderInput,
  ): Promise<{ order: OrderDto; replayed: boolean }> {
    const idempotencyKey = input.idempotencyKey.trim();
    if (!idempotencyKey) {
      throw new DomainError("VALIDATION_ERROR", "idempotencyKey is required.", 400);
    }
    if (!input.confirmationId.trim()) {
      throw new DomainError("VALIDATION_ERROR", "confirmationId is required.", 400);
    }

    const now = this.clock();

    try {
      return await this.db.$transaction(async (tx) => {
        // 1. Idempotency check first: return existing order on duplicate request.
        const existingOrder = await tx.order.findUnique({
          where: { userId_idempotencyKey: { userId: auth.userId, idempotencyKey } },
          include: { items: true, events: { orderBy: { createdAt: "asc" } } },
        });
        if (existingOrder) {
          return { order: this.formatOrderDto(existingOrder), replayed: true };
        }

        // 2. Load confirmation strictly scoped to authenticated user (prevents IDOR).
        const confirmation = await tx.orderConfirmation.findFirst({
          where: { id: input.confirmationId, userId: auth.userId },
        });
        if (!confirmation) {
          throw new DomainError("CONFIRMATION_INVALID", "Valid confirmationId not found.", 404);
        }
        if (confirmation.invalidatedAt !== null) {
          throw new DomainError(
            "CONFIRMATION_INVALID",
            "Confirmation was invalidated by a cart change. Please preview again.",
            409,
          );
        }
        if (confirmation.consumedAt !== null) {
          throw new DomainError(
            "CONFIRMATION_CONSUMED",
            "Confirmation has already been used.",
            409,
          );
        }
        if (confirmation.expiresAt.getTime() <= now.getTime()) {
          throw new DomainError(
            "CONFIRMATION_EXPIRED",
            "Confirmation has expired. Please preview again.",
            409,
          );
        }

        // 3. Re-read authoritative cart, restaurant, and dish records.
        const cart = await tx.cart.findFirst({
          where: { id: confirmation.cartId, userId: auth.userId },
          include: {
            restaurant: true,
            items: { include: { dish: true }, orderBy: { dishId: "asc" } },
          },
        });
        if (!cart || !cart.restaurant || cart.items.length === 0) {
          throw new DomainError("EMPTY_CART", "Cart is empty.", 400);
        }
        if (cart.version !== confirmation.cartVersion) {
          throw new DomainError(
            "CONFIRMATION_MISMATCH",
            "Cart version changed since preview. Please preview again.",
            409,
          );
        }

        // 4. Revalidate restaurant open status, dish availability, diet & allergen safety.
        if (!cart.restaurant.isOpen) {
          throw new DomainError(
            "RESTAURANT_CLOSED",
            `Restaurant "${cart.restaurant.name}" is closed and cannot accept orders.`,
            409,
          );
        }
        for (const item of cart.items) {
          if (!item.dish.isAvailable) {
            throw new DomainError(
              "CONFLICT",
              `Dish "${item.dish.name}" is no longer available.`,
              409,
            );
          }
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
          if (!safety.safe) {
            throw new DomainError("SAFETY_VIOLATION", safety.reasons.join(" "), 422, {
              reasons: safety.reasons,
              dishId: item.dish.id,
            });
          }
        }

        // 5. Recompute authoritative pricing and ensure it matches previewed total.
        const pricing = calculateOrderPricing(
          cart.items.map((i) => ({ unitPricePaise: i.dish.pricePaise, quantity: i.quantity })),
        );
        if (pricing.totalPaise !== confirmation.totalPaise) {
          throw new DomainError(
            "CONFIRMATION_MISMATCH",
            "Order total changed since preview. Please preview again.",
            409,
          );
        }

        // 6. Fail-closed high-value approval check for orders > ₹2,000.
        if (pricing.requiresHighValueApproval) {
          if (
            !confirmation.highValueApprovedAt ||
            !confirmation.highValueApprovalTokenHash ||
            !input.highValueApprovalToken
          ) {
            throw new DomainError(
              "HIGH_VALUE_APPROVAL_REQUIRED",
              "Orders exceeding ₹2,000 require verifiable explicit user approval bound to this confirmation.",
              403,
            );
          }

          const expectedToken = this.computeHighValueApprovalToken({
            confirmationId: confirmation.id,
            userId: auth.userId,
            cartVersion: cart.version,
            totalPaise: pricing.totalPaise,
          });
          const suppliedHash = hashToken(input.highValueApprovalToken);
          const expectedHash = hashToken(expectedToken);

          if (
            !safeTimingEqualHex(suppliedHash, confirmation.highValueApprovalTokenHash) ||
            !safeTimingEqualHex(suppliedHash, expectedHash)
          ) {
            throw new DomainError(
              "HIGH_VALUE_APPROVAL_REQUIRED",
              "High-value approval token is invalid or does not match this order.",
              403,
            );
          }
        }

        // 7. Atomically consume confirmation (prevents concurrent replay races).
        const consume = await tx.orderConfirmation.updateMany({
          where: {
            id: confirmation.id,
            userId: auth.userId,
            consumedAt: null,
            invalidatedAt: null,
            expiresAt: { gt: now },
          },
          data: { consumedAt: now },
        });
        if (consume.count !== 1) {
          throw new DomainError(
            "CONFIRMATION_CONSUMED",
            "Confirmation was already consumed or invalidated.",
            409,
          );
        }

        // 8. Create Order, OrderItem snapshots, initial OrderEvent, and clear cart atomically.
        const order = await tx.order.create({
          data: {
            userId: auth.userId,
            restaurantId: cart.restaurant.id,
            confirmationId: confirmation.id,
            idempotencyKey,
            status: "PLACED",
            subtotalPaise: pricing.subtotalPaise,
            deliveryFeePaise: pricing.deliveryFeePaise,
            taxPaise: pricing.taxPaise,
            totalPaise: pricing.totalPaise,
            etaMinutes: confirmation.etaMinutes,
            deliveryAddress: input.deliveryAddress?.trim() || auth.profile.address?.trim() || null,
            items: {
              create: cart.items.map((i) => ({
                dishId: i.dish.id,
                dishNameSnapshot: i.dish.name,
                unitPricePaiseSnapshot: i.dish.pricePaise,
                quantity: i.quantity,
              })),
            },
            events: {
              create: {
                status: "PLACED",
                note: "Order placed successfully.",
              },
            },
          },
          include: { items: true, events: { orderBy: { createdAt: "asc" } } },
        });

        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        await tx.cart.update({
          where: { id: cart.id },
          data: {
            restaurantId: null,
            version: { increment: 1 },
          },
        });

        return { order: this.formatOrderDto(order), replayed: false };
      });
    } catch (err) {
      // Handle concurrent duplicate idempotency key race gracefully.
      if (isPrismaUniqueConstraintError(err)) {
        const winner = await this.db.order.findUnique({
          where: { userId_idempotencyKey: { userId: auth.userId, idempotencyKey } },
          include: { items: true, events: { orderBy: { createdAt: "asc" } } },
        });
        if (winner) {
          return { order: this.formatOrderDto(winner), replayed: true };
        }
      }
      throw err;
    }
  }

  /**
   * Builds a compact, user-scoped preference memory from previous non-cancelled orders.
   * This is context for "my usual" requests only; current explicit constraints always win.
   */
  async getPreferenceMemory(auth: AuthContext): Promise<{
    ordersConsidered: number;
    favoriteDishes: Array<{ name: string; restaurantName: string; quantity: number; orderCount: number; lastOrderedAt: Date }>;
  }> {
    const orders = await this.db.order.findMany({
      where: { userId: auth.userId, status: { not: "CANCELLED" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { items: true, restaurant: true },
    });
    const favorites = new Map<string, {
      name: string;
      restaurantName: string;
      quantity: number;
      orderCount: number;
      lastOrderedAt: Date;
    }>();
    for (const order of orders) {
      const restaurantName = String(order.restaurant?.name ?? "Unknown restaurant").slice(0, 100);
      for (const item of order.items) {
        const name = [...String(item.dishNameSnapshot ?? "")]
          .filter((character) => {
            const code = character.charCodeAt(0);
            return code >= 32 && code !== 127;
          })
          .join("")
          .trim()
          .slice(0, 100);
        if (!name) continue;
        const key = `${order.restaurantId}:${name.toLowerCase()}`;
        const existing = favorites.get(key);
        if (existing) {
          existing.quantity += item.quantity;
          existing.orderCount += 1;
        } else {
          favorites.set(key, {
            name,
            restaurantName,
            quantity: item.quantity,
            orderCount: 1,
            lastOrderedAt: order.createdAt,
          });
        }
      }
    }
    return {
      ordersConsidered: orders.length,
      favoriteDishes: [...favorites.values()]
        .sort((a, b) => b.orderCount - a.orderCount || b.quantity - a.quantity || b.lastOrderedAt.getTime() - a.lastOrderedAt.getTime())
        .slice(0, 5),
    };
  }

  /** Tracks an order belonging strictly to the authenticated user (prevents IDOR). */
  async trackOrder(auth: AuthContext, orderId: string): Promise<OrderDto> {
    const order = await this.db.order.findFirst({
      where: { id: orderId, userId: auth.userId },
      include: { items: true, events: { orderBy: { createdAt: "asc" } } },
    });

    if (!order) {
      throw new DomainError("NOT_FOUND", `Order "${orderId}" was not found.`, 404);
    }

    const now = this.clock();
    const simulated = computeSimulatedStatus(order.status, order.createdAt, now);
    const missingEvents = pendingLifecycleEvents(order.createdAt, now, order.events);
    if (simulated !== order.status || missingEvents.length > 0) {
      const updated = await this.db.order.update({
        where: { id: order.id },
        data: {
          status: simulated,
          ...(missingEvents.length > 0 ? { events: { create: missingEvents } } : {}),
        },
        include: { items: true, events: { orderBy: { createdAt: "asc" } } },
      });
      return this.formatOrderDto(updated);
    }

    return this.formatOrderDto(order);
  }

  /** Cancels an order owned by the authenticated user if still in a cancellable state. */
  async cancelOrder(auth: AuthContext, orderId: string, reason?: string): Promise<OrderDto> {
    return this.db.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, userId: auth.userId },
        include: { items: true, events: { orderBy: { createdAt: "asc" } } },
      });

      if (!order) {
        throw new DomainError("NOT_FOUND", `Order "${orderId}" was not found.`, 404);
      }

      const currentStatus = computeSimulatedStatus(order.status, order.createdAt, this.clock());
      if (!CANCELLABLE_STATUSES.has(currentStatus)) {
        throw new DomainError(
          "ORDER_NOT_CANCELLABLE",
          `Order cannot be cancelled while in status "${currentStatus}".`,
          409,
        );
      }

      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          status: "CANCELLED",
          events: {
            create: {
              status: "CANCELLED",
              note: reason?.trim() || "Order cancelled by user.",
            },
          },
        },
        include: { items: true, events: { orderBy: { createdAt: "asc" } } },
      });

      return this.formatOrderDto(updated);
    });
  }
}
