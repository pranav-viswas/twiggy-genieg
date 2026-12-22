import type { AllergenInfoStatus, DishVegType, UserDiet } from "./constants.js";

export interface DishSafetyInput {
  name: string;
  vegType: DishVegType;
  isJainFriendly: boolean;
  allergens: string[];
  allergenInfoStatus: AllergenInfoStatus;
}

export interface SafetyCheckResult {
  safe: boolean;
  reasons: string[];
}

/**
 * Conservative fish-allergen detection policy (Mandatory Correction B):
 * In twiggy_genie_v1, "Fish Fry" dishes carry empty allergen arrays [].
 * We preserve raw dataset values, mark their allergenInfoStatus as "UNKNOWN",
 * AND conservatively block fish-named dishes whenever a user lists a "fish" allergen.
 */
export const FISH_NAME_PATTERN =
  /\b(fish|salmon|tuna|cod|mackerel|sardine|pomfret|surmai|rohu|hilsa|rawas|kingfish)\b/i;

/**
 * Returns true when a dish name indicates fish/seafood finfish, yet the raw
 * allergen array does not include "fish".
 */
export function isFishAllergenMetadataMissing(dishName: string, allergens: string[]): boolean {
  if (!FISH_NAME_PATTERN.test(dishName)) return false;
  return !allergens.some((a) => a.trim().toLowerCase() === "fish");
}

/**
 * Infers conservative AllergenInfoStatus for seeded dataset dishes without
 * mutating the original raw allergens array.
 */
export function inferAllergenInfoStatus(
  dishName: string,
  allergens: string[],
): AllergenInfoStatus {
  return isFishAllergenMetadataMissing(dishName, allergens) ? "UNKNOWN" : "COMPLETE";
}

export function isDietCompatible(
  userDiet: UserDiet,
  dishVegType: DishVegType,
  isJainFriendly: boolean,
): boolean {
  switch (userDiet) {
    case "veg":
      return dishVegType === "veg";
    case "jain":
      return dishVegType === "veg" && isJainFriendly;
    case "eggetarian":
      return dishVegType === "veg" || dishVegType === "egg";
    case "nonveg":
      return true;
  }
}

/**
 * Authoritative dish safety check shared across REST, MCP, and web chat.
 * Fails safely whenever allergen metadata is missing or uncertain.
 */
export function checkDishSafety(
  profile: { diet: UserDiet; allergens: string[] },
  dish: DishSafetyInput,
): SafetyCheckResult {
  const reasons: string[] = [];

  if (!isDietCompatible(profile.diet, dish.vegType, dish.isJainFriendly)) {
    reasons.push(
      `Dish "${dish.name}" (veg_type=${dish.vegType}, jain_friendly=${dish.isJainFriendly}) violates diet "${profile.diet}".`,
    );
  }

  const userAllergens = profile.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (userAllergens.length > 0) {
    if (dish.allergenInfoStatus !== "COMPLETE") {
      reasons.push(
        `Dish "${dish.name}" has ${dish.allergenInfoStatus} allergen data; blocked conservatively for user with allergens [${userAllergens.join(", ")}].`,
      );
    } else {
      const dishAllergens = new Set(dish.allergens.map((a) => a.trim().toLowerCase()));
      for (const allergen of userAllergens) {
        if (dishAllergens.has(allergen)) {
          reasons.push(`Dish "${dish.name}" contains restricted allergen "${allergen}".`);
        } else if (allergen === "fish" && FISH_NAME_PATTERN.test(dish.name)) {
          reasons.push(
            `Dish "${dish.name}" is fish-named with no "fish" allergen tag in raw dataset; blocked under conservative fish-allergy policy.`,
          );
        }
      }
    }
  }

  return { safe: reasons.length === 0, reasons };
}
