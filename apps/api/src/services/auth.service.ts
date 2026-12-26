import crypto from "node:crypto";
import { accountLoginSchema, accountRegistrationSchema, evalTokenRequestSchema, rupeesToPaise, type SupportedCity } from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import { DomainError } from "./errors.js";
import { isPrismaUniqueConstraintError, systemClock, type AuthContext, type ClockFn } from "./types.js";

export interface AuthServiceOptions {
  clock?: ClockFn;
  defaultTokenTtlHours?: number;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRawToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function extractBearerToken(authorizationHeader: string | undefined): string {
  if (!authorizationHeader) {
    throw new DomainError("UNAUTHORIZED", "Missing Authorization header.", 401);
  }
  const match = authorizationHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match || !match[1]) {
    throw new DomainError(
      "UNAUTHORIZED",
      "Authorization header must use format: Bearer <token>.",
      401,
    );
  }
  return match[1];
}


/** Store passwords using a per-user random salt and scrypt; never persist plaintext. */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return ["scrypt", salt, derived].join("$");
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [algorithm, salt, expectedHex] = storedHash.split("$");
  if (algorithm !== "scrypt" || !salt || !expectedHex || !/^[0-9a-f]{128}$/i.test(expectedHex)) {
    return false;
  }
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}

type AccountUserRecord = {
  id: string;
  email: string | null;
  name: string | null;
  profile: {
    diet: AuthContext["profile"]["diet"];
    allergens: string[];
    city: string;
    budgetPaise: number | null;
    deliveryAddress: string | null;
    lat: number | null;
    lng: number | null;
  } | null;
};

function formatAccountSession(user: AccountUserRecord, token: string, expiresAt: Date) {
  if (!user.profile || !user.email) {
    throw new DomainError("CONFLICT", "Customer account profile is incomplete.", 500);
  }
  return {
    token,
    expiresAt,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      profile: {
        diet: user.profile.diet,
        allergens: user.profile.allergens,
        city: user.profile.city as SupportedCity,
        budgetPaise: user.profile.budgetPaise,
        address: user.profile.deliveryAddress,
        lat: user.profile.lat,
        lng: user.profile.lng,
      },
    },
  };
}

export class AuthService {
  private readonly clock: ClockFn;
  private readonly defaultTokenTtlHours: number;

  constructor(
    private readonly db: PrismaClient,
    options: AuthServiceOptions = {},
  ) {
    this.clock = options.clock ?? systemClock;
    this.defaultTokenTtlHours = options.defaultTokenTtlHours ?? 24;
  }


  /** Creates a standard password-based account, profile, cart, and hashed bearer token. */
  async registerAccount(rawInput: unknown) {
    const parsed = accountRegistrationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Invalid account registration details.", 400, {
        issues: parsed.error.issues,
      });
    }

    const input = parsed.data;
    const token = generateRawToken();
    const expiresAt = new Date(this.clock().getTime() + this.defaultTokenTtlHours * 60 * 60 * 1000);
    const passwordHash = hashPassword(input.password);
    const budgetPaise = input.budget !== undefined ? rupeesToPaise(input.budget) : null;

    try {
      const user = await this.db.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: input.email,
            name: input.name,
            passwordHash,
            isEval: false,
            profile: {
              create: {
                diet: input.diet,
                allergens: input.allergens,
                city: input.city,
                deliveryAddress: input.address,
                budgetPaise,
              },
            },
            cart: { create: { version: 1 } },
          },
          include: { profile: true },
        });
        await tx.authToken.create({
          data: {
            userId: created.id,
            tokenHash: hashToken(token),
            label: "customer-session",
            expiresAt,
          },
        });
        return created;
      });
      return formatAccountSession(user as AccountUserRecord, token, expiresAt);
    } catch (err) {
      if (isPrismaUniqueConstraintError(err)) {
        throw new DomainError("CONFLICT", "An account with this email already exists.", 409);
      }
      throw err;
    }
  }

  /** Verifies a password using constant-time comparison and issues a fresh bearer token. */
  async loginAccount(rawInput: unknown) {
    const parsed = accountLoginSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Invalid login details.", 400, {
        issues: parsed.error.issues,
      });
    }

    const input = parsed.data;
    const user = await this.db.user.findUnique({
      where: { email: input.email },
      include: { profile: true },
    });
    if (!user || !user.passwordHash || !verifyPassword(input.password, user.passwordHash)) {
      throw new DomainError("UNAUTHORIZED", "Invalid email or password.", 401);
    }

    const token = generateRawToken();
    const expiresAt = new Date(this.clock().getTime() + this.defaultTokenTtlHours * 60 * 60 * 1000);
    await this.db.authToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        label: "customer-session",
        expiresAt,
      },
    });
    return formatAccountSession(user as AccountUserRecord, token, expiresAt);
  }

  /**
   * Creates a fresh isolated evaluation user, profile, empty cart, and hashed Bearer token.
   * Raw token is returned once and NEVER persisted in PostgreSQL.
   */
  async createEvalUserAndToken(
    rawInput: unknown,
    options?: { ttlHours?: number; label?: string },
  ): Promise<{
    token: string;
    userId: string;
    expiresAt: Date;
    profile: AuthContext["profile"];
  }> {
    const parsed = evalTokenRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Invalid eval token request.", 400, {
        issues: parsed.error.issues,
      });
    }

    const input = parsed.data;
    const rawToken = generateRawToken();
    const tokenHash = hashToken(rawToken);
    const now = this.clock();
    const ttlHours = options?.ttlHours ?? this.defaultTokenTtlHours;
    const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);
    const budgetPaise = input.budget !== undefined ? rupeesToPaise(input.budget) : null;

    const created = await this.db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          isEval: true,
          profile: {
            create: {
              diet: input.diet,
              allergens: input.allergens,
              city: input.city,
              budgetPaise,
            },
          },
          cart: {
            create: {
              version: 1,
            },
          },
          tokens: {
            create: {
              tokenHash,
              label: options?.label ?? "eval",
              expiresAt,
            },
          },
        },
        include: {
          profile: true,
        },
      });
      return user;
    });

    const profile = created.profile;
    if (!profile) {
      throw new DomainError("CONFLICT", "Failed to create evaluation user profile.", 500);
    }

    return {
      token: rawToken,
      userId: created.id,
      expiresAt,
      profile: {
        diet: profile.diet,
        allergens: profile.allergens,
        city: profile.city as SupportedCity,
        budgetPaise: profile.budgetPaise,
        address: profile.deliveryAddress,
        lat: profile.lat,
        lng: profile.lng,
      },
    };
  }

  /**
   * Verifies a raw Bearer token against its SHA-256 hash in the database.
   * Rejects missing, unknown, revoked, or expired tokens.
   */
  async verifyBearerToken(rawToken: string | undefined): Promise<AuthContext> {
    if (!rawToken || rawToken.trim().length === 0) {
      throw new DomainError("UNAUTHORIZED", "Bearer token is required.", 401);
    }

    const tokenHash = hashToken(rawToken.trim());
    const record = await this.db.authToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            profile: true,
          },
        },
      },
    });

    if (!record) {
      throw new DomainError("UNAUTHORIZED", "Invalid authentication token.", 401);
    }

    if (record.revokedAt !== null) {
      throw new DomainError("UNAUTHORIZED", "Authentication token has been revoked.", 401);
    }

    if (record.expiresAt.getTime() <= this.clock().getTime()) {
      throw new DomainError("UNAUTHORIZED", "Authentication token has expired.", 401);
    }

    const profile = record.user.profile;
    if (!profile) {
      throw new DomainError("UNAUTHORIZED", "User profile is missing for token.", 401);
    }

    return {
      userId: record.userId,
      tokenId: record.id,
      isEval: record.user.isEval,
      profile: {
        diet: profile.diet,
        allergens: profile.allergens,
        city: profile.city as SupportedCity,
        budgetPaise: profile.budgetPaise,
        address: profile.deliveryAddress,
        lat: profile.lat,
        lng: profile.lng,
      },
    };
  }

  /** Convenience helper combining Authorization header parsing and DB verification. */
  async authenticateHeader(authorizationHeader: string | undefined): Promise<AuthContext> {
    const rawToken = extractBearerToken(authorizationHeader);
    return this.verifyBearerToken(rawToken);
  }

  /** Revokes a token only if it belongs to the authenticated user (prevents IDOR). */
  async revokeToken(auth: AuthContext, tokenId: string): Promise<void> {
    const result = await this.db.authToken.updateMany({
      where: {
        id: tokenId,
        userId: auth.userId,
        revokedAt: null,
      },
      data: {
        revokedAt: this.clock(),
      },
    });

    if (result.count === 0) {
      throw new DomainError("NOT_FOUND", "Token not found or already revoked.", 404);
    }
  }
}
