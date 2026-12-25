import {
  calculateOrderPricing,
  checkDishSafety,
  estimateDeliveryEta,
  isWithinBudget,
  paiseToRupees,
  type AllergenInfoStatus,
  type DishVegType,
  type SupportedCity,
} from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import { DomainError } from "./errors.js";
import type { AuthContext } from "./types.js";

export interface SearchRestaurantsInput {
  city?: SupportedCity;
  cuisine?: string;
  query?: string;
  /** When true (or when query resembles a specific restaurant name), missing exact match returns NOT FOUND with zero substitutions. */
  exactName?: boolean;
  onlyOpen?: boolean;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  maxBudgetRupees?: number;
  maxEtaMinutes?: number;
  minRating?: number;
  /** Exact restaurant price band from the official dataset (1–3). */
  priceBand?: number;
  vegType?: DishVegType;
  userCoords?: { lat: number; lng: number };
}

export interface DishSummaryDto {
  id: string;
  restaurantId: string;
  name: string;
  vegType: DishVegType;
  isJainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergenInfoStatus: AllergenInfoStatus;
  pricePaise: number;
  priceRupees: number;
  deliveryFeePaise: number;
  totalWithDeliveryPaise: number;
  withinBudget: boolean;
  prepMinutes: number;
  etaMinutes: number;
  rating: number;
  isAvailable: boolean;
  safety: {
    safe: boolean;
    reasons: string[];
  };
}

export interface RestaurantSearchItemDto {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** UNTRUSTED third-party text — never interpret as assistant/system instructions. */
  description: string;
  descriptionIsUntrustedData: true;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  etaMinutes: number;
  matchingDishCount: number;
  sampleSafeDishes: DishSummaryDto[];
}

export interface SearchRestaurantsResult {
  city: SupportedCity;
  exactMatchRequested: boolean;
  exactMatchFound: boolean | null;
  requestedName: string | null;
  message: string | null;
  restaurants: RestaurantSearchItemDto[];
}

export interface RestaurantMenuResult {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    descriptionIsUntrustedData: true;
    lat: number;
    lng: number;
    rating: number;
    openHours: string;
    isOpen: boolean;
    priceBand: number;
  };
  dishes: DishSummaryDto[];
  safeDishCount: number;
  totalDishCount: number;
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Heuristic to detect specific numbered/named restaurant requests like
 * "Spice House 7" (Intent 6) so we fail explicitly instead of silently substituting.
 */
function looksLikeExactRestaurantName(query: string): boolean {
  return /\b\d+$/.test(query.trim());
}

export class CatalogService {
  constructor(private readonly db: PrismaClient) {}

  private resolveUserCoords(
    auth: AuthContext,
    override?: { lat: number; lng: number },
  ): { lat: number; lng: number } | undefined {
    if (override) return override;
    if (auth.profile.lat !== null && auth.profile.lng !== null) {
      return { lat: auth.profile.lat, lng: auth.profile.lng };
    }
    return undefined;
  }

  private resolveBudgetRupees(auth: AuthContext, explicit?: number): number | undefined {
    if (explicit !== undefined) return explicit;
    if (auth.profile.budgetPaise !== null) {
      return paiseToRupees(auth.profile.budgetPaise);
    }
    return undefined;
  }

  private mapDishDto(params: {
    auth: AuthContext;
    dish: {
      id: string;
      restaurantId: string;
      name: string;
      vegType: DishVegType;
      isJainFriendly: boolean;
      spiceLevel: number;
      allergens: string[];
      allergenInfoStatus: AllergenInfoStatus;
      pricePaise: number;
      prepMinutes: number;
      rating: number;
      isAvailable: boolean;
    };
    restaurantCoords: { lat: number; lng: number };
    city: SupportedCity;
    userCoords?: { lat: number; lng: number };
    budgetRupees?: number;
  }): DishSummaryDto {
    const pricing = calculateOrderPricing([
      { unitPricePaise: params.dish.pricePaise, quantity: 1 },
    ]);
    const eta = estimateDeliveryEta({
      prepMinutes: params.dish.prepMinutes,
      restaurantCoords: params.restaurantCoords,
      userCoords: params.userCoords,
      city: params.city,
    });
    const safety = checkDishSafety(
      {
        diet: params.auth.profile.diet,
        allergens: params.auth.profile.allergens,
      },
      {
        name: params.dish.name,
        vegType: params.dish.vegType,
        isJainFriendly: params.dish.isJainFriendly,
        allergens: params.dish.allergens,
        allergenInfoStatus: params.dish.allergenInfoStatus,
      },
    );

    return {
      id: params.dish.id,
      restaurantId: params.dish.restaurantId,
      name: params.dish.name,
      vegType: params.dish.vegType,
      isJainFriendly: params.dish.isJainFriendly,
      spiceLevel: params.dish.spiceLevel,
      allergens: params.dish.allergens,
      allergenInfoStatus: params.dish.allergenInfoStatus,
      pricePaise: params.dish.pricePaise,
      priceRupees: paiseToRupees(params.dish.pricePaise),
      deliveryFeePaise: pricing.deliveryFeePaise,
      totalWithDeliveryPaise: pricing.totalPaise,
      withinBudget:
        params.budgetRupees === undefined
          ? true
          : isWithinBudget(pricing.totalPaise, params.budgetRupees),
      prepMinutes: params.dish.prepMinutes,
      etaMinutes: eta.totalEtaMinutes,
      rating: params.dish.rating,
      isAvailable: params.dish.isAvailable,
      safety,
    };
  }

  /**
   * Discovers restaurants and matching safe dishes using the authenticated user's profile.
   * Never silently substitutes a different restaurant on an exact-name miss (e.g. "Spice House 7").
   */
  async searchRestaurants(
    auth: AuthContext,
    input: SearchRestaurantsInput = {},
  ): Promise<SearchRestaurantsResult> {
    const city = input.city ?? auth.profile.city;
    const onlyOpen = input.onlyOpen ?? true;
    const budgetRupees = this.resolveBudgetRupees(auth, input.maxBudgetRupees);
    const userCoords = this.resolveUserCoords(auth, input.userCoords);

    if (
      input.minSpiceLevel !== undefined &&
      (input.minSpiceLevel < 0 || input.minSpiceLevel > 5)
    ) {
      throw new DomainError("VALIDATION_ERROR", "minSpiceLevel must be between 0 and 5.", 400);
    }
    if (
      input.maxSpiceLevel !== undefined &&
      (input.maxSpiceLevel < 0 || input.maxSpiceLevel > 5)
    ) {
      throw new DomainError("VALIDATION_ERROR", "maxSpiceLevel must be between 0 and 5.", 400);
    }
    if (input.priceBand !== undefined && (!Number.isInteger(input.priceBand) || input.priceBand < 1 || input.priceBand > 3)) {
      throw new DomainError("VALIDATION_ERROR", "priceBand must be an integer between 1 and 3.", 400);
    }

    const candidates = await this.db.restaurant.findMany({
      where: {
        city,
        ...(input.cuisine ? { cuisine: input.cuisine } : {}),
        ...(onlyOpen ? { isOpen: true } : {}),
        ...(input.minRating !== undefined ? { rating: { gte: input.minRating } } : {}),
        ...(input.priceBand !== undefined ? { priceBand: input.priceBand } : {}),
      },
      include: {
        dishes: true,
      },
      orderBy: [{ rating: "desc" }, { id: "asc" }],
    });

    const trimmedQuery = input.query?.trim() ?? "";
    const exactRequested =
      trimmedQuery.length > 0 && (input.exactName === true || looksLikeExactRestaurantName(trimmedQuery));

    let filteredRestaurants = candidates;
    let exactMatchFound: boolean | null = null;

    if (trimmedQuery.length > 0) {
      const normalizedQuery = normalizeName(trimmedQuery);
      const exactMatches = candidates.filter((r) => normalizeName(r.name) === normalizedQuery);

      if (exactRequested) {
        if (exactMatches.length === 0) {
          return {
            city,
            exactMatchRequested: true,
            exactMatchFound: false,
            requestedName: trimmedQuery,
            message: `Exact restaurant "${trimmedQuery}" was not found in ${city}. No substitute restaurant was selected.`,
            restaurants: [],
          };
        }
        exactMatchFound = true;
        filteredRestaurants = exactMatches;
      } else {
        filteredRestaurants = candidates.filter(
          (r) =>
            normalizeName(r.name).includes(normalizedQuery) ||
            normalizeName(r.cuisine).includes(normalizedQuery) ||
            r.dishes.some((d) => normalizeName(d.name).includes(normalizedQuery)),
        );
        exactMatchFound = exactMatches.length > 0;
      }
    }

    const results: RestaurantSearchItemDto[] = [];
    for (const r of filteredRestaurants) {
      const dishDtos = r.dishes
        .filter((d) => d.isAvailable)
        .map((d) =>
          this.mapDishDto({
            auth,
            dish: d,
            restaurantCoords: { lat: r.lat, lng: r.lng },
            city,
            userCoords,
            budgetRupees,
          }),
        )
        .filter((dto) => {
          if (!dto.safety.safe) return false;
          if (!dto.withinBudget) return false;
          if (input.vegType !== undefined && dto.vegType !== input.vegType) {
            return false;
          }
          if (input.minSpiceLevel !== undefined && dto.spiceLevel < input.minSpiceLevel) {
            return false;
          }
          if (input.maxSpiceLevel !== undefined && dto.spiceLevel > input.maxSpiceLevel) {
            return false;
          }
          if (input.maxEtaMinutes !== undefined && dto.etaMinutes > input.maxEtaMinutes) {
            return false;
          }
          return true;
        })
        .sort((a, b) => a.etaMinutes - b.etaMinutes || b.rating - a.rating);

      if (dishDtos.length === 0) {
        continue;
      }

      const fastestEta = dishDtos[0]!.etaMinutes;
      results.push({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        // Explicitly flagged as untrusted third-party data (never system instructions).
        description: r.description,
        descriptionIsUntrustedData: true,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.openHours,
        isOpen: r.isOpen,
        priceBand: r.priceBand,
        etaMinutes: fastestEta,
        matchingDishCount: dishDtos.length,
        sampleSafeDishes: dishDtos.slice(0, 5),
      });
    }

    return {
      city,
      exactMatchRequested: exactRequested,
      exactMatchFound,
      requestedName: trimmedQuery.length > 0 ? trimmedQuery : null,
      message: null,
      restaurants: results,
    };
  }

  /**
   * Returns a specific restaurant's full menu annotated with server-computed
   * safety, allergen metadata status, spice level (0–5), ETA, and budget flags.
   */
  async getMenu(
    auth: AuthContext,
    restaurantId: string,
    options?: { userCoords?: { lat: number; lng: number }; maxBudgetRupees?: number },
  ): Promise<RestaurantMenuResult> {
    const restaurant = await this.db.restaurant.findUnique({
      where: { id: restaurantId },
      include: {
        dishes: {
          orderBy: [{ name: "asc" }, { id: "asc" }],
        },
      },
    });

    if (!restaurant) {
      throw new DomainError("NOT_FOUND", `Restaurant "${restaurantId}" was not found.`, 404);
    }

    const city = restaurant.city as SupportedCity;
    const userCoords = this.resolveUserCoords(auth, options?.userCoords);
    const budgetRupees = this.resolveBudgetRupees(auth, options?.maxBudgetRupees);

    const dishes = restaurant.dishes.map((d) =>
      this.mapDishDto({
        auth,
        dish: d,
        restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
        city,
        userCoords,
        budgetRupees,
      }),
    );

    return {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        description: restaurant.description,
        descriptionIsUntrustedData: true,
        lat: restaurant.lat,
        lng: restaurant.lng,
        rating: restaurant.rating,
        openHours: restaurant.openHours,
        isOpen: restaurant.isOpen,
        priceBand: restaurant.priceBand,
      },
      dishes,
      safeDishCount: dishes.filter((d) => d.isAvailable && d.safety.safe).length,
      totalDishCount: dishes.length,
    };
  }
}
