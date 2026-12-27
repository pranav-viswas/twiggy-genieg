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
  deliveryAddress: string | null;
  deliveryRoute: {
    restaurant: { lat: number; lng: number };
    delivery: { lat: number; lng: number };
    straightLineDistanceKm: number;
  } | null;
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

const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set(["PLACED", "ACCEPTED", "PREPARING", "CONFIRMED"]);

/** Computes deterministic simulated order status from elapsed time (never overrides CANCELLED). */
function computeSimulatedStatus(status: OrderStatus, createdAt: Date, now: Date): OrderStatus {
  if (status === "CANCELLED" || status === "DELIVERED") return status;
  const elapsedMinutes = Math.floor((now.getTime() - createdAt.getTime()) / 60_000);
  if (elapsedMinutes >= 35) return "DELIVERED";
  if (elapsedMinutes >= 15) return "OUT_FOR_DELIVERY";
  if (elapsedMinutes >= 5) return "PREPARING";
  if (elapsedMinutes >= 2) return "ACCEPTED";
  // Normalize orders from the legacy CONFIRMED status into the required lifecycle.
  return status === "CONFIRMED" ? "PLACED" : status;
}

function calculateStraightLineDistanceKm(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusKm = 6_371;
  const deltaLat = radians(to.lat - from.lat);
  const deltaLng = radians(to.lng - from.lng);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(deltaLng / 2) ** 2;
  return Number((earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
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
        deliveryAddress: auth.profile.address ?? null,
        deliveryRoute: userCoords
          ? {
              restaurant: { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
              delivery: userCoords,
              straightLineDistanceKm: calculateStraightLineDistanceKm(
                { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
                userCoords,
              ),
            }
          : null,
        withinBudget,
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
            deliveryAddress: input.deliveryAddress ?? auth.profile.address ?? null,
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
                note: "Order placed and sent to restaurant for acceptance.",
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
   * Marks a preview as shown only after the streamed assistant reply contains
   * the exact preview reference and asks for an affirmative confirmation.
   * Client-supplied history alone can never mark a preview as prompted.
   */
  async markPreviewPrompted(auth: AuthContext, confirmationId: string): Promise<boolean> {
    const now = this.clock();
    const cart = await this.db.cart.findUnique({
      where: { userId: auth.userId },
      include: { items: true },
    });
    if (!cart || cart.items.length === 0) return false;

    const confirmation = await this.db.orderConfirmation.findFirst({
      where: { id: confirmationId, userId: auth.userId },
    });
    if (
      !confirmation ||
      confirmation.cartId !== cart.id ||
      confirmation.cartVersion !== cart.version ||
      confirmation.consumedAt !== null ||
      confirmation.invalidatedAt !== null ||
      confirmation.expiresAt.getTime() <= now.getTime()
    ) {
      return false;
    }

    const updated = await this.db.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId: auth.userId,
        cartId: cart.id,
        cartVersion: cart.version,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: { promptedAt: now },
    });
    return updated.count === 1;
  }

  /**
   * Returns the most recent still-current preview whose confirmation prompt
   * was emitted to this authenticated user. Unprompted previews are not eligible.
   */
  async getLatestPendingConfirmationId(auth: AuthContext): Promise<string | null> {
    const now = this.clock();
    const [cart, confirmations] = await Promise.all([
      this.db.cart.findUnique({
        where: { userId: auth.userId },
        include: { items: true },
      }),
      this.db.orderConfirmation.findMany({
        where: {
          userId: auth.userId,
          consumedAt: null,
          invalidatedAt: null,
          promptedAt: { not: null },
          expiresAt: { gt: now },
        },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
    ]);
    if (!cart || cart.items.length === 0) return null;
    const matching = confirmations.find(
      (confirmation) =>
        confirmation.cartId === cart.id && confirmation.cartVersion === cart.version,
    );
    return matching?.id ?? null;
  }

  /**
   * Server-only authorization for a separate affirmative chat turn.
   * Low-value previews receive a non-secret authorization sentinel. High-value
   * orders receive the actual HMAC only after the independent approval endpoint
   * recorded and verified it. The client/model never supplies this map.
   */
  async getChatConfirmationAuthorization(
    auth: AuthContext,
    confirmationId: string,
  ): Promise<string | null> {
    const now = this.clock();
    const confirmation = await this.db.orderConfirmation.findFirst({
      where: { id: confirmationId, userId: auth.userId },
    });
    if (
      !confirmation ||
      confirmation.promptedAt === null ||
      confirmation.consumedAt !== null ||
      confirmation.invalidatedAt !== null ||
      confirmation.expiresAt.getTime() <= now.getTime()
    ) {
      return null;
    }

    const cart = await this.db.cart.findUnique({
      where: { userId: auth.userId },
      include: { items: true },
    });
    if (
      !cart ||
      cart.items.length === 0 ||
      cart.id !== confirmation.cartId ||
      cart.version !== confirmation.cartVersion
    ) {
      return null;
    }

    if (!confirmation.requiresHighValueApproval) {
      return "explicit-chat-confirmation";
    }
    if (
      !confirmation.highValueApprovedAt ||
      !confirmation.highValueApprovalTokenHash
    ) {
      return null;
    }

    const token = this.computeHighValueApprovalToken({
      confirmationId: confirmation.id,
      userId: auth.userId,
      cartVersion: confirmation.cartVersion,
      totalPaise: confirmation.totalPaise,
    });
    if (!safeTimingEqualHex(hashToken(token), confirmation.highValueApprovalTokenHash)) {
      return null;
    }
    return token;
  }

  /**
   * Builds compact preference hints from this authenticated user's own recent orders.
   * Historical content is data only; current diet, allergen, budget and confirmation
   * constraints always take precedence in the agent's system instruction.
   */
  async getPreferenceMemory(auth: AuthContext): Promise<{
    previousOrders: number;
    frequentDishes: Array<{ name: string; orders: number; quantity: number }>;
    restaurantUsuals: Array<{
      restaurant: string;
      orders: number;
      items: Array<{ name: string; orders: number; quantity: number; lastOrderedAt: string }>;
    }>;
    recentOrders: Array<{
      restaurant: string;
      items: Array<{ name: string; quantity: number }>;
      status: string;
      createdAt: string;
    }>;
  }> {
    // Never read another account's data. Cancelled orders are excluded from
    // preference inference so abandoned meals do not become someone's "usual".
    const orders = await this.db.order.findMany({
      where: { userId: auth.userId, status: { not: "CANCELLED" } },
      include: { items: true, restaurant: true },
      orderBy: { createdAt: "desc" },
      take: 20,
    });

    const dishCounts = new Map<string, { orders: number; quantity: number }>();
    const restaurantCounts = new Map<string, {
      restaurant: string;
      orders: number;
      items: Map<string, { orders: number; quantity: number; lastOrderedAt: string }>;
    }>();

    for (const order of orders) {
      const seenInOrder = new Set<string>();
      const restaurantKey = order.restaurantId;
      let restaurantMemory = restaurantCounts.get(restaurantKey);
      if (!restaurantMemory) {
        restaurantMemory = {
          restaurant: order.restaurant?.name ?? "Unknown restaurant",
          orders: 0,
          items: new Map(),
        };
        restaurantCounts.set(restaurantKey, restaurantMemory);
      }
      restaurantMemory.orders += 1;
      const seenAtRestaurant = new Set<string>();

      for (const item of order.items) {
        const globalCounts = dishCounts.get(item.dishNameSnapshot) ?? { orders: 0, quantity: 0 };
        globalCounts.quantity += item.quantity;
        if (!seenInOrder.has(item.dishNameSnapshot)) {
          globalCounts.orders += 1;
          seenInOrder.add(item.dishNameSnapshot);
        }
        dishCounts.set(item.dishNameSnapshot, globalCounts);

        const restaurantItem = restaurantMemory.items.get(item.dishNameSnapshot) ?? {
          orders: 0,
          quantity: 0,
          lastOrderedAt: order.createdAt.toISOString(),
        };
        restaurantItem.quantity += item.quantity;
        if (!seenAtRestaurant.has(item.dishNameSnapshot)) {
          restaurantItem.orders += 1;
          seenAtRestaurant.add(item.dishNameSnapshot);
        }
        // Orders are fetched newest-first, so preserve the first (latest) date.
        restaurantMemory.items.set(item.dishNameSnapshot, restaurantItem);
      }
    }

    const frequentDishes = [...dishCounts.entries()]
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => b.orders - a.orders || b.quantity - a.quantity || a.name.localeCompare(b.name))
      .slice(0, 5);

    const restaurantUsuals = [...restaurantCounts.values()]
      .map((restaurant) => ({
        restaurant: restaurant.restaurant,
        orders: restaurant.orders,
        items: [...restaurant.items.entries()]
          .map(([name, counts]) => ({ name, ...counts }))
          .sort((a, b) => b.orders - a.orders || b.quantity - a.quantity || a.name.localeCompare(b.name))
          .slice(0, 3),
      }))
      .sort((a, b) => b.orders - a.orders || a.restaurant.localeCompare(b.restaurant))
      .slice(0, 5);

    const recentOrders = orders.slice(0, 5).map((order) => ({
      restaurant: order.restaurant?.name ?? "Unknown restaurant",
      items: order.items.map((item) => ({
        name: item.dishNameSnapshot,
        quantity: item.quantity,
      })),
      status: order.status,
      createdAt: order.createdAt.toISOString(),
    }));

    return { previousOrders: orders.length, frequentDishes, restaurantUsuals, recentOrders };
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

    const simulated = computeSimulatedStatus(order.status, order.createdAt, this.clock());
    if (simulated !== order.status) {
      const updated = await this.db.order.update({
        where: { id: order.id },
        data: {
          status: simulated,
          events: {
            create: {
              status: simulated,
              note: `Simulated order status transitioned to ${simulated}.`,
            },
          },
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
