import crypto from "node:crypto";
import { evalTokenRequestSchema, rupeesToPaise, type SupportedCity } from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import { DomainError } from "./errors.js";
import { systemClock, type AuthContext, type ClockFn } from "./types.js";
import {
  loginAccountSchema,
  registerAccountSchema,
  type LoginAccountInput,
  type RegisterAccountInput,
} from "../schemas/auth.schemas.js";

export interface AuthServiceOptions {
  clock?: ClockFn;
  defaultTokenTtlHours?: number;
}

const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELISM = 1;
const PASSWORD_KEY_LENGTH = 64;
const PASSWORD_SALT_LENGTH = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

type AccountRecord = {
  id: string;
  name: string | null;
  email: string | null;
  profile: {
    diet: AuthContext["profile"]["diet"];
    allergens: string[];
    city: string;
    address: string | null;
    budgetPaise: number | null;
    lat: number | null;
    lng: number | null;
  } | null;
};

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRawToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

async function derivePasswordKey(password: string, salt: Buffer, cost = SCRYPT_COST): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      PASSWORD_KEY_LENGTH,
      {
        N: cost,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELISM,
        maxmem: SCRYPT_MAXMEM,
      },
      (error, key) => {
        if (error) reject(error);
        else resolve(key as Buffer);
      },
    );
  });
}

/** Passwords are stored as versioned scrypt hashes; plaintext is never persisted. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(PASSWORD_SALT_LENGTH);
  const key = await derivePasswordKey(password, salt);
  return [
    "scrypt",
    String(SCRYPT_COST),
    String(SCRYPT_BLOCK_SIZE),
    String(SCRYPT_PARALLELISM),
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const [algorithm, costValue, blockValue, parallelValue, saltValue, keyValue, extra] =
    encodedHash.split("$");
  const cost = Number(costValue);
  const blockSize = Number(blockValue);
  const parallelism = Number(parallelValue);

  if (
    algorithm !== "scrypt" ||
    extra !== undefined ||
    !Number.isInteger(cost) ||
    cost < 16_384 ||
    cost > 65_536 ||
    blockSize !== SCRYPT_BLOCK_SIZE ||
    parallelism !== SCRYPT_PARALLELISM ||
    !saltValue ||
    !keyValue
  ) {
    // Keep the failed-login path computationally similar to a valid password check.
    await derivePasswordKey(password, Buffer.alloc(PASSWORD_SALT_LENGTH));
    return false;
  }

  const salt = Buffer.from(saltValue, "base64url");
  const expected = Buffer.from(keyValue, "base64url");
  if (salt.length !== PASSWORD_SALT_LENGTH || expected.length !== PASSWORD_KEY_LENGTH) {
    await derivePasswordKey(password, Buffer.alloc(PASSWORD_SALT_LENGTH));
    return false;
  }

  const actual = await derivePasswordKey(password, salt, cost);
  return crypto.timingSafeEqual(actual, expected);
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

  private createSessionExpiry(ttlHours?: number): Date {
    const ttl = ttlHours ?? this.defaultTokenTtlHours;
    return new Date(this.clock().getTime() + ttl * 60 * 60 * 1000);
  }

  private toAccountSession(
    user: AccountRecord,
    token: string,
    expiresAt: Date,
  ) {
    if (!user.profile || !user.email) {
      throw new DomainError("CONFLICT", "Account profile is incomplete.", 409);
    }
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      user: {
        id: user.id,
        name: user.name ?? "Twiggy Genie user",
        email: user.email,
      },
      profile: {
        diet: user.profile.diet,
        allergens: user.profile.allergens,
        city: user.profile.city as SupportedCity,
        address: user.profile.address ?? "",
        ...(user.profile.budgetPaise !== null
          ? { budget: user.profile.budgetPaise / 100 }
          : {}),
        ...(user.profile.lat !== null && user.profile.lng !== null
          ? { lat: user.profile.lat, lng: user.profile.lng }
          : {}),
      },
    };
  }

  /**
   * Creates a personal account, stored profile, empty user-scoped cart, and
   * a hashed web Bearer token. Email is normalized and unique; passwords use scrypt.
   */
  async registerAccount(rawInput: unknown) {
    const parsed = registerAccountSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Invalid account registration details.", 400, {
        issues: parsed.error.issues,
      });
    }
    const input: RegisterAccountInput = parsed.data;
    const token = generateRawToken();
    const tokenHash = hashToken(token);
    const expiresAt = this.createSessionExpiry();
    const passwordHash = await hashPassword(input.password);
    const budgetPaise = input.budget !== undefined ? rupeesToPaise(input.budget) : null;

    try {
      const user = await this.db.$transaction((tx) =>
        tx.user.create({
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
                address: input.address,
                budgetPaise,
                lat: input.lat ?? null,
                lng: input.lng ?? null,
              },
            },
            cart: { create: { version: 1 } },
            tokens: {
              create: {
                tokenHash,
                label: "web",
                expiresAt,
              },
            },
          },
          include: { profile: true },
        }),
      );
      return this.toAccountSession(user, token, expiresAt);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: string }).code === "P2002"
      ) {
        throw new DomainError("CONFLICT", "An account with this email already exists.", 409);
      }
      throw error;
    }
  }

  /** Verifies an email/password pair and issues a new independently revocable session token. */
  async loginAccount(rawInput: unknown) {
    const parsed = loginAccountSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Invalid email or password.", 400);
    }
    const input: LoginAccountInput = parsed.data;
    const user = await this.db.user.findUnique({
      where: { email: input.email },
      include: { profile: true },
    });

    if (!user?.passwordHash || !user.profile || user.isEval) {
      await derivePasswordKey(input.password, Buffer.alloc(PASSWORD_SALT_LENGTH));
      throw new DomainError("UNAUTHORIZED", "Email or password is incorrect.", 401);
    }
    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new DomainError("UNAUTHORIZED", "Email or password is incorrect.", 401);
    }

    const token = generateRawToken();
    const expiresAt = this.createSessionExpiry();
    await this.db.authToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        label: "web",
        expiresAt,
      },
    });
    return this.toAccountSession(user, token, expiresAt);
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
        address: profile.address,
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
        address: profile.address,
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

  /** Saves a delivery pin only to the authenticated user's own profile. */
  async updateDeliveryLocation(
    auth: AuthContext,
    input: { lat: number; lng: number },
  ): Promise<{ lat: number; lng: number }> {
    if (
      !Number.isFinite(input.lat) ||
      input.lat < -90 ||
      input.lat > 90 ||
      !Number.isFinite(input.lng) ||
      input.lng < -180 ||
      input.lng > 180
    ) {
      throw new DomainError("VALIDATION_ERROR", "Delivery coordinates are outside valid ranges.", 400);
    }
    const updated = await this.db.userProfile.update({
      where: { userId: auth.userId },
      data: { lat: input.lat, lng: input.lng },
    });
    return { lat: updated.lat!, lng: updated.lng! };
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
