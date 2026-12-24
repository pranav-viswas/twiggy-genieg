import crypto from "node:crypto";
import { evalTokenRequestSchema, rupeesToPaise, type SupportedCity } from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import { DomainError } from "./errors.js";
import { systemClock, type AuthContext, type ClockFn } from "./types.js";

export interface AuthServiceOptions {
  clock?: ClockFn;
  defaultTokenTtlHours?: number;
}

export interface RegisterAccountInput {
  email: string;
  name: string;
  password: string;
  address: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: SupportedCity;
  budget?: number;
  lat?: number;
  lng?: number;
}

export interface LoginAccountInput {
  email: string;
  password: string;
}

export interface AccountSessionResult {
  token: string;
  userId: string;
  expiresAt: Date;
  profile: AuthContext["profile"];
}

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;

function derivePasswordKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEY_LENGTH,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key as Buffer)),
    );
  });
}

/** Passwords are stored using scrypt with a fresh per-account random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await derivePasswordKey(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}
/** Constant-time password verification; malformed hashes fail closed. */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (n !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P) return false;
  try {
    const salt = Buffer.from(parts[4]!, "base64url");
    const expected = Buffer.from(parts[5]!, "base64url");
    if (salt.length !== 16 || expected.length !== SCRYPT_KEY_LENGTH) return false;
    const actual = await derivePasswordKey(password, salt);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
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
        address: profile.address,
        budgetPaise: profile.budgetPaise,
        lat: profile.lat,
        lng: profile.lng,
      },
    };
  }

  /**
   * Registers a full account, stores an scrypt password hash, creates its profile/cart,
   * and issues a SHA-256-hashed Bearer token. The plaintext password is never stored.
   */
  async registerUser(input: RegisterAccountInput): Promise<AccountSessionResult> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.db.user.findUnique({ where: { email } });
    if (existing) {
      throw new DomainError("CONFLICT", "An account with this email already exists.", 409);
    }

    const passwordHash = await hashPassword(input.password);
    const rawToken = generateRawToken();
    const expiresAt = new Date(this.clock().getTime() + this.defaultTokenTtlHours * 60 * 60 * 1000);
    const budgetPaise = input.budget !== undefined ? rupeesToPaise(input.budget) : null;

    let created: any;
    try {
      created = await this.db.$transaction(async (tx) =>
        tx.user.create({
          data: {
            email,
            name: input.name.trim(),
            passwordHash,
            isEval: false,
            profile: {
              create: {
                diet: input.diet,
                allergens: [...new Set(input.allergens.map((a) => a.trim().toLowerCase()))],
                city: input.city,
                address: input.address.trim(),
                budgetPaise,
                lat: input.lat ?? null,
                lng: input.lng ?? null,
              },
            },
            cart: { create: { version: 1 } },
            tokens: {
              create: {
                tokenHash: hashToken(rawToken),
                label: "account",
                expiresAt,
              },
            },
          },
          include: { profile: true },
        }),
      );
    } catch (err) {
      const racedUser = await this.db.user.findUnique({ where: { email } }).catch(() => null);
      if (racedUser) {
        throw new DomainError("CONFLICT", "An account with this email already exists.", 409);
      }
      throw err;
    }

    if (!created.profile) {
      throw new DomainError("CONFLICT", "Failed to create the account profile.", 500);
    }
    return {
      token: rawToken,
      userId: created.id,
      expiresAt,
      profile: {
        diet: created.profile.diet,
        allergens: created.profile.allergens,
        city: created.profile.city as SupportedCity,
        address: created.profile.address,
        budgetPaise: created.profile.budgetPaise,
        lat: created.profile.lat,
        lng: created.profile.lng,
      },
    };
  }

  /** Logs into an account with normalized email and a verified scrypt password. */
  async loginUser(input: LoginAccountInput): Promise<AccountSessionResult> {
    const email = input.email.trim().toLowerCase();
    const user = await this.db.user.findUnique({
      where: { email },
      include: { profile: true },
    });

    // Keep the error intentionally generic to avoid account enumeration.
    if (!user?.passwordHash || !user.profile || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new DomainError("UNAUTHORIZED", "Email or password is incorrect.", 401);
    }

    const rawToken = generateRawToken();
    const expiresAt = new Date(this.clock().getTime() + this.defaultTokenTtlHours * 60 * 60 * 1000);
    await this.db.authToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(rawToken),
        label: "account",
        expiresAt,
      },
    });

    return {
      token: rawToken,
      userId: user.id,
      expiresAt,
      profile: {
        diet: user.profile.diet,
        allergens: user.profile.allergens,
        city: user.profile.city as SupportedCity,
        address: user.profile.address,
        budgetPaise: user.profile.budgetPaise,
        lat: user.profile.lat,
        lng: user.profile.lng,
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
