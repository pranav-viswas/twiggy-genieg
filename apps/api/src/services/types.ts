import type { SupportedCity, UserDiet } from "@twiggy/shared";

export interface AuthenticatedProfile {
  diet: UserDiet;
  allergens: string[];
  city: SupportedCity;
  budgetPaise: number | null;
  address?: string | null;
  lat: number | null;
  lng: number | null;
}

/**
 * Trusted identity derived exclusively from a verified Bearer token.
 * Services MUST accept `AuthContext` instead of any client-supplied userId.
 */
export interface AuthContext {
  userId: string;
  tokenId: string;
  isEval: boolean;
  profile: AuthenticatedProfile;
}

/** Injectable clock so expiry and lifecycle tests are 100% deterministic. */
export type ClockFn = () => Date;

export const systemClock: ClockFn = () => new Date();

/** Minimal subset of PrismaClient error shape for unique constraint races (P2002). */
export function isPrismaUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}
