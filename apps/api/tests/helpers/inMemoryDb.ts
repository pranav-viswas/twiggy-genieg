import crypto from "node:crypto";
import type { PrismaClient } from "@twiggy/db";

type UserRow = {
  id: string;
  email: string | null;
  name: string | null;
  isEval: boolean;
  passwordHash: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type UserProfileRow = {
  userId: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  address: string | null;
  budgetPaise: number | null;
  lat: number | null;
  lng: number | null;
  updatedAt: Date;
};

type AuthTokenRow = {
  id: string;
  userId: string;
  tokenHash: string;
  label: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
};

type RestaurantRow = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  createdAt: Date;
  updatedAt: Date;
};

type DishRow = {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  isJainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergenInfoStatus: "COMPLETE" | "MISSING" | "UNKNOWN";
  pricePaise: number;
  prepMinutes: number;
  rating: number;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type CartRow = {
  id: string;
  userId: string;
  restaurantId: string | null;
  version: number;
  updatedAt: Date;
};

type CartItemRow = {
  id: string;
  cartId: string;
  dishId: string;
  quantity: number;
};

type OrderConfirmationRow = {
  id: string;
  userId: string;
  cartId: string;
  cartVersion: number;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  etaMinutes: number;
  requiresHighValueApproval: boolean;
  highValueApprovedAt: Date | null;
  highValueApprovalMethod: string | null;
  highValueApprovalTokenHash: string | null;
  expiresAt: Date;
  invalidatedAt: Date | null;
  consumedAt: Date | null;
  promptedAt: Date | null;
  createdAt: Date;
};

type OrderRow = {
  id: string;
  userId: string;
  restaurantId: string;
  confirmationId: string;
  idempotencyKey: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED" | "CONFIRMED";
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  etaMinutes: number;
  deliveryAddress: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type OrderItemRow = {
  id: string;
  orderId: string;
  dishId: string;
  dishNameSnapshot: string;
  unitPricePaiseSnapshot: number;
  quantity: number;
};

type OrderEventRow = {
  id: string;
  orderId: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED" | "CONFIRMED";
  note: string | null;
  createdAt: Date;
};

function makeUniqueError(): Error & { code: string } {
  const err = new Error("Unique constraint violation") as Error & { code: string };
  err.code = "P2002";
  return err;
}

/**
 * Isolated in-memory transactional PrismaClient double for Phase 2A unit tests.
 * Zero network calls, zero writes to Neon production.
 */
export function createInMemoryDb(seed?: {
  restaurants?: Partial<RestaurantRow>[];
  dishes?: Partial<DishRow>[];
}) {
  const now = new Date("2026-12-22T12:00:00.000Z");

  const users = new Map<string, UserRow>();
  const profiles = new Map<string, UserProfileRow>();
  const tokens = new Map<string, AuthTokenRow>();
  const restaurants = new Map<string, RestaurantRow>();
  const dishes = new Map<string, DishRow>();
  const carts = new Map<string, CartRow>();
  const cartItems = new Map<string, CartItemRow>();
  const confirmations = new Map<string, OrderConfirmationRow>();
  const orders = new Map<string, OrderRow>();
  const orderItems = new Map<string, OrderItemRow>();
  const orderEvents = new Map<string, OrderEventRow>();

  for (const r of seed?.restaurants ?? []) {
    const row: RestaurantRow = {
      id: r.id!,
      name: r.name!,
      city: r.city ?? "Bengaluru",
      cuisine: r.cuisine ?? "South Indian",
      description: r.description ?? "Freshly cooked food.",
      lat: r.lat ?? 12.9716,
      lng: r.lng ?? 77.5946,
      rating: r.rating ?? 4.5,
      openHours: r.openHours ?? "10:00-23:00",
      isOpen: r.isOpen ?? true,
      priceBand: r.priceBand ?? 2,
      createdAt: now,
      updatedAt: now,
    };
    restaurants.set(row.id, row);
  }

  for (const d of seed?.dishes ?? []) {
    const row: DishRow = {
      id: d.id!,
      restaurantId: d.restaurantId!,
      name: d.name!,
      vegType: d.vegType ?? "veg",
      isJainFriendly: d.isJainFriendly ?? false,
      spiceLevel: d.spiceLevel ?? 2,
      allergens: d.allergens ? [...d.allergens] : [],
      allergenInfoStatus: d.allergenInfoStatus ?? "COMPLETE",
      pricePaise: d.pricePaise ?? 20_000,
      prepMinutes: d.prepMinutes ?? 15,
      rating: d.rating ?? 4.4,
      isAvailable: d.isAvailable ?? true,
      createdAt: now,
      updatedAt: now,
    };
    dishes.set(row.id, row);
  }

  // Serializes $transaction calls just like PostgreSQL row locks / atomic commits.
  let txChain = Promise.resolve();

  const attachCart = (cart: CartRow, include?: Record<string, unknown>) => {
    const result: Record<string, unknown> = { ...cart };
    if (include?.restaurant) {
      result.restaurant = cart.restaurantId ? (restaurants.get(cart.restaurantId) ?? null) : null;
    }
    if (include?.items) {
      const items = [...cartItems.values()]
        .filter((i) => i.cartId === cart.id)
        .sort((a, b) => a.dishId.localeCompare(b.dishId))
        .map((i) => {
          const itemInclude =
            typeof include.items === "object" && include.items !== null
              ? (include.items as { include?: { dish?: boolean } }).include
              : undefined;
          return itemInclude?.dish ? { ...i, dish: dishes.get(i.dishId)! } : { ...i };
        });
      result.items = items;
    }
    return result;
  };

  const attachOrder = (order: OrderRow, include?: Record<string, unknown>) => {
    const result: Record<string, unknown> = { ...order };
    if (include?.items) {
      result.items = [...orderItems.values()].filter((i) => i.orderId === order.id);
    }
    if (include?.restaurant) {
      result.restaurant = restaurants.get(order.restaurantId) ?? null;
    }
    if (include?.events) {
      result.events = [...orderEvents.values()]
        .filter((e) => e.orderId === order.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    }
    return result;
  };

  const client = {
    user: {
      async create(args: { data: Record<string, unknown>; include?: { profile?: boolean } }) {
        const id = crypto.randomUUID();
        const user: UserRow = {
          id,
          email: (args.data.email as string | undefined) ?? null,
          name: (args.data.name as string | undefined) ?? null,
          isEval: Boolean(args.data.isEval),
          passwordHash: (args.data.passwordHash as string | undefined) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        users.set(id, user);

        const profileCreate = (args.data.profile as { create?: Record<string, unknown> } | undefined)
          ?.create;
        if (profileCreate) {
          profiles.set(id, {
            userId: id,
            diet: profileCreate.diet as UserProfileRow["diet"],
            allergens: [...((profileCreate.allergens as string[]) ?? [])],
            city: profileCreate.city as string,
            address: (profileCreate.address as string | null | undefined) ?? null,
            budgetPaise: (profileCreate.budgetPaise as number | null) ?? null,
            lat: (profileCreate.lat as number | null) ?? null,
            lng: (profileCreate.lng as number | null) ?? null,
            updatedAt: now,
          });
        }

        const cartCreate = (args.data.cart as { create?: { version?: number } } | undefined)?.create;
        if (cartCreate) {
          const cartId = crypto.randomUUID();
          carts.set(cartId, {
            id: cartId,
            userId: id,
            restaurantId: null,
            version: cartCreate.version ?? 1,
            updatedAt: now,
          });
        }

        const tokenCreate = (args.data.tokens as { create?: Record<string, unknown> } | undefined)
          ?.create;
        if (tokenCreate) {
          const tokenId = crypto.randomUUID();
          tokens.set(tokenId, {
            id: tokenId,
            userId: id,
            tokenHash: tokenCreate.tokenHash as string,
            label: (tokenCreate.label as string) ?? "eval",
            expiresAt: tokenCreate.expiresAt as Date,
            revokedAt: null,
            createdAt: now,
          });
        }

        return args.include?.profile ? { ...user, profile: profiles.get(id) ?? null } : user;
      },
      async findUnique(args: { where: { email?: string; id?: string }; include?: { profile?: boolean } }) {
        const user = [...users.values()].find((u) =>
          (args.where.email !== undefined && u.email === args.where.email) ||
          (args.where.id !== undefined && u.id === args.where.id),
        );
        if (!user) return null;
        return args.include?.profile ? { ...user, profile: profiles.get(user.id) ?? null } : { ...user };
      },
    },
    authToken: {
      async create(args: { data: { userId: string; tokenHash: string; label?: string; expiresAt: Date } }) {
        const id = crypto.randomUUID();
        const token: AuthTokenRow = {
          id,
          userId: args.data.userId,
          tokenHash: args.data.tokenHash,
          label: args.data.label ?? "account",
          expiresAt: args.data.expiresAt,
          revokedAt: null,
          createdAt: now,
        };
        tokens.set(id, token);
        return { ...token };
      },
      async findUnique(args: { where: { tokenHash: string } }) {
        const found = [...tokens.values()].find((t) => t.tokenHash === args.where.tokenHash);
        if (!found) return null;
        const user = users.get(found.userId)!;
        const profile = profiles.get(found.userId) ?? null;
        return { ...found, user: { ...user, profile } };
      },
      async updateMany(args: {
        where: { id?: string; userId?: string; revokedAt?: null };
        data: { revokedAt?: Date };
      }) {
        let count = 0;
        for (const t of tokens.values()) {
          if (args.where.id && t.id !== args.where.id) continue;
          if (args.where.userId && t.userId !== args.where.userId) continue;
          if (args.where.revokedAt === null && t.revokedAt !== null) continue;
          if (args.data.revokedAt !== undefined) t.revokedAt = args.data.revokedAt;
          count++;
        }
        return { count };
      },
    },
    restaurant: {
      async findMany(args: {
        where?: {
          city?: string;
          cuisine?: string;
          isOpen?: boolean;
          rating?: { gte?: number };
          priceBand?: number;
        };
      }) {
        return [...restaurants.values()]
          .filter((r) => {
            if (args.where?.city && r.city !== args.where.city) return false;
            if (args.where?.cuisine && r.cuisine !== args.where.cuisine) return false;
            if (args.where?.isOpen !== undefined && r.isOpen !== args.where.isOpen) return false;
            if (args.where?.rating?.gte !== undefined && r.rating < args.where.rating.gte) return false;
            if (args.where?.priceBand !== undefined && r.priceBand !== args.where.priceBand) return false;
            return true;
          })
          .sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id))
          .map((r) => ({
            ...r,
            dishes: [...dishes.values()].filter((d) => d.restaurantId === r.id),
          }));
      },
      async findUnique(args: { where: { id: string } }) {
        const r = restaurants.get(args.where.id);
        if (!r) return null;
        return {
          ...r,
          dishes: [...dishes.values()]
            .filter((d) => d.restaurantId === r.id)
            .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
        };
      },
    },
    dish: {
      async findUnique(args: { where: { id: string } }) {
        const d = dishes.get(args.where.id);
        if (!d) return null;
        return { ...d, restaurant: restaurants.get(d.restaurantId)! };
      },
    },
    cart: {
      async findUnique(args: {
        where: { id?: string; userId?: string };
        include?: Record<string, unknown>;
      }) {
        const cart = args.where.id
          ? carts.get(args.where.id)
          : [...carts.values()].find((c) => c.userId === args.where.userId);
        return cart ? attachCart(cart, args.include) : null;
      },
      async findFirst(args: {
        where: { id?: string; userId?: string };
        include?: Record<string, unknown>;
      }) {
        const cart = [...carts.values()].find(
          (c) =>
            (!args.where.id || c.id === args.where.id) &&
            (!args.where.userId || c.userId === args.where.userId),
        );
        return cart ? attachCart(cart, args.include) : null;
      },
      async create(args: {
        data: { userId: string; restaurantId?: string | null; version?: number };
        include?: Record<string, unknown>;
      }) {
        const cart: CartRow = {
          id: crypto.randomUUID(),
          userId: args.data.userId,
          restaurantId: args.data.restaurantId ?? null,
          version: args.data.version ?? 1,
          updatedAt: now,
        };
        carts.set(cart.id, cart);
        return attachCart(cart, args.include);
      },
      async update(args: {
        where: { id: string };
        data: { restaurantId?: string | null; version?: { increment: number } };
      }) {
        const cart = carts.get(args.where.id)!;
        if ("restaurantId" in args.data) cart.restaurantId = args.data.restaurantId ?? null;
        if (args.data.version?.increment) cart.version += args.data.version.increment;
        cart.updatedAt = now;
        return { ...cart };
      },
    },
    cartItem: {
      async findUnique(args: { where: { cartId_dishId: { cartId: string; dishId: string } } }) {
        return (
          [...cartItems.values()].find(
            (i) =>
              i.cartId === args.where.cartId_dishId.cartId &&
              i.dishId === args.where.cartId_dishId.dishId,
          ) ?? null
        );
      },
      async create(args: { data: { cartId: string; dishId: string; quantity: number } }) {
        const item: CartItemRow = { id: crypto.randomUUID(), ...args.data };
        cartItems.set(item.id, item);
        return { ...item };
      },
      async update(args: { where: { id: string }; data: { quantity: number } }) {
        const item = cartItems.get(args.where.id)!;
        item.quantity = args.data.quantity;
        return { ...item };
      },
      async delete(args: { where: { id: string } }) {
        const item = cartItems.get(args.where.id)!;
        cartItems.delete(args.where.id);
        return item;
      },
      async deleteMany(args: { where: { cartId: string } }) {
        let count = 0;
        for (const [id, item] of cartItems.entries()) {
          if (item.cartId === args.where.cartId) {
            cartItems.delete(id);
            count++;
          }
        }
        return { count };
      },
      async count(args: { where: { cartId: string } }) {
        return [...cartItems.values()].filter((i) => i.cartId === args.where.cartId).length;
      },
    },
    orderConfirmation: {
      async create(args: { data: Omit<OrderConfirmationRow, "id" | "highValueApprovedAt" | "highValueApprovalMethod" | "highValueApprovalTokenHash" | "invalidatedAt" | "consumedAt" | "createdAt"> }) {
        const row: OrderConfirmationRow = {
          id: crypto.randomUUID(),
          ...args.data,
          highValueApprovedAt: null,
          highValueApprovalMethod: null,
          highValueApprovalTokenHash: null,
          invalidatedAt: null,
          consumedAt: null,
          promptedAt: null,
          createdAt: now,
        };
        confirmations.set(row.id, row);
        return { ...row };
      },
      async findMany(args: {
        where: {
          userId?: string;
          consumedAt?: null;
          invalidatedAt?: null;
          promptedAt?: { not: null };
          expiresAt?: { gt: Date };
        };
        orderBy?: { createdAt: "asc" | "desc" };
        take?: number;
      }) {
        let rows = [...confirmations.values()].filter((row) => {
          if (args.where.userId && row.userId !== args.where.userId) return false;
          if (args.where.consumedAt === null && row.consumedAt !== null) return false;
          if (args.where.invalidatedAt === null && row.invalidatedAt !== null) return false;
          if (args.where.promptedAt?.not === null && row.promptedAt === null) return false;
          if (args.where.expiresAt?.gt && row.expiresAt.getTime() <= args.where.expiresAt.gt.getTime()) {
            return false;
          }
          return true;
        });
        rows.sort((a, b) => args.orderBy?.createdAt === "asc"
          ? a.createdAt.getTime() - b.createdAt.getTime()
          : b.createdAt.getTime() - a.createdAt.getTime());
        if (args.take !== undefined) rows = rows.slice(0, args.take);
        return rows.map((row) => ({ ...row }));
      },
      async findFirst(args: { where: { id: string; userId: string } }) {
        const row = confirmations.get(args.where.id);
        if (!row || row.userId !== args.where.userId) return null;
        return { ...row };
      },
      async updateMany(args: {
        where: {
          id?: string;
          userId?: string;
          cartId?: string;
          consumedAt?: null;
          invalidatedAt?: null;
          promptedAt?: { not: null };
          expiresAt?: { gt: Date };
        };
        data: Partial<OrderConfirmationRow>;
      }) {
        let count = 0;
        for (const c of confirmations.values()) {
          if (args.where.id && c.id !== args.where.id) continue;
          if (args.where.userId && c.userId !== args.where.userId) continue;
          if (args.where.cartId && c.cartId !== args.where.cartId) continue;
          if (args.where.consumedAt === null && c.consumedAt !== null) continue;
          if (args.where.invalidatedAt === null && c.invalidatedAt !== null) continue;
          if (args.where.promptedAt?.not === null && c.promptedAt === null) continue;
          if (args.where.expiresAt?.gt && c.expiresAt.getTime() <= args.where.expiresAt.gt.getTime()) {
            continue;
          }
          Object.assign(c, args.data);
          count++;
        }
        return { count };
      },
    },
    order: {
      async findMany(args: {
        where: { userId?: string; status?: { not?: string } };
        include?: Record<string, unknown>;
        orderBy?: { createdAt: "asc" | "desc" };
        take?: number;
      }) {
        let rows = [...orders.values()].filter((order) => {
          if (args.where.userId && order.userId !== args.where.userId) return false;
          if (args.where.status?.not && order.status === args.where.status.not) return false;
          return true;
        });
        rows.sort((a, b) => args.orderBy?.createdAt === "asc"
          ? a.createdAt.getTime() - b.createdAt.getTime()
          : b.createdAt.getTime() - a.createdAt.getTime());
        if (args.take !== undefined) rows = rows.slice(0, args.take);
        return rows.map((order) => attachOrder(order, args.include));
      },
      async findUnique(args: {
        where: { userId_idempotencyKey: { userId: string; idempotencyKey: string } };
        include?: Record<string, unknown>;
      }) {
        const found = [...orders.values()].find(
          (o) =>
            o.userId === args.where.userId_idempotencyKey.userId &&
            o.idempotencyKey === args.where.userId_idempotencyKey.idempotencyKey,
        );
        return found ? attachOrder(found, args.include) : null;
      },
      async findFirst(args: {
        where: { id: string; userId: string };
        include?: Record<string, unknown>;
      }) {
        const found = orders.get(args.where.id);
        if (!found || found.userId !== args.where.userId) return null;
        return attachOrder(found, args.include);
      },
      async create(args: {
        data: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) {
        const userId = args.data.userId as string;
        const idempotencyKey = args.data.idempotencyKey as string;
        const confirmationId = args.data.confirmationId as string;

        const duplicateKey = [...orders.values()].some(
          (o) => o.userId === userId && o.idempotencyKey === idempotencyKey,
        );
        const duplicateConf = [...orders.values()].some((o) => o.confirmationId === confirmationId);
        if (duplicateKey || duplicateConf) throw makeUniqueError();

        const id = crypto.randomUUID();
        const createdAt = (args.data.createdAt as Date | undefined) ?? now;
        const order: OrderRow = {
          id,
          userId,
          restaurantId: args.data.restaurantId as string,
          confirmationId,
          idempotencyKey,
          status: (args.data.status as OrderRow["status"]) ?? "CONFIRMED",
          subtotalPaise: args.data.subtotalPaise as number,
          deliveryFeePaise: args.data.deliveryFeePaise as number,
          taxPaise: (args.data.taxPaise as number) ?? 0,
          totalPaise: args.data.totalPaise as number,
          etaMinutes: args.data.etaMinutes as number,
          deliveryAddress: (args.data.deliveryAddress as string | null) ?? null,
          createdAt,
          updatedAt: createdAt,
        };
        orders.set(id, order);

        const itemCreates =
          (args.data.items as { create?: Array<Omit<OrderItemRow, "id" | "orderId">> } | undefined)
            ?.create ?? [];
        for (const ic of itemCreates) {
          const itemId = crypto.randomUUID();
          orderItems.set(itemId, { id: itemId, orderId: id, ...ic });
        }

        const eventCreate = (
          args.data.events as { create?: { status: OrderEventRow["status"]; note?: string } } | undefined
        )?.create;
        if (eventCreate) {
          const eventId = crypto.randomUUID();
          orderEvents.set(eventId, {
            id: eventId,
            orderId: id,
            status: eventCreate.status,
            note: eventCreate.note ?? null,
            createdAt,
          });
        }

        return attachOrder(order, args.include);
      },
      async update(args: {
        where: { id: string };
        data: {
          status?: OrderRow["status"];
          events?: { create?: { status: OrderEventRow["status"]; note?: string } };
        };
        include?: Record<string, unknown>;
      }) {
        const order = orders.get(args.where.id)!;
        if (args.data.status) order.status = args.data.status;
        if (args.data.events?.create) {
          const eventId = crypto.randomUUID();
          orderEvents.set(eventId, {
            id: eventId,
            orderId: order.id,
            status: args.data.events.create.status,
            note: args.data.events.create.note ?? null,
            createdAt: new Date(Date.now()),
          });
        }
        return attachOrder(order, args.include);
      },
    },
    async $transaction<T>(fn: (tx: typeof client) => Promise<T>): Promise<T> {
      const next = txChain.then(() => fn(client));
      txChain = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };

  return {
    db: client as unknown as PrismaClient,
    stores: { users, profiles, tokens, restaurants, dishes, carts, cartItems, confirmations, orders, orderItems, orderEvents },
  };
}
