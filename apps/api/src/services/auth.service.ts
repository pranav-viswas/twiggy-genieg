import crypto from "node:crypto";
import { evalTokenRequestSchema, rupeesToPaise, type SupportedCity } from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import { DomainError } from "./errors.js";
import { systemClock, type AuthContext, type ClockFn } from "./types.js";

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
