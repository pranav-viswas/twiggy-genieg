import { describe, expect, it } from "vitest";
import {
  CITY_CENTER_COORDS,
  calculateOrderPricing,
  checkDishSafety,
  estimateDeliveryEta,
  inferAllergenInfoStatus,
  isFishAllergenMetadataMissing,
  isWithinBudget,
  rupeesToPaise,
} from "../src/index.js";

describe("@twiggy/shared frozen rules", () => {
  it("calculates flat ₹30 delivery fee, 0 GST, and > ₹2,000 high-value gate", () => {
    const empty = calculateOrderPricing([]);
    expect(empty.totalPaise).toBe(0);
    expect(empty.deliveryFeePaise).toBe(0);

    const normal = calculateOrderPricing([{ unitPricePaise: rupeesToPaise(250), quantity: 1 }]);
    expect(normal.subtotalPaise).toBe(25000);
    expect(normal.deliveryFeePaise).toBe(3000);
    expect(normal.taxPaise).toBe(0);
    expect(normal.totalPaise).toBe(28000);
    expect(normal.requiresHighValueApproval).toBe(false);
    expect(isWithinBudget(normal.totalPaise, 300)).toBe(true);
    expect(isWithinBudget(normal.totalPaise, 270)).toBe(false);

    const exact2000 = calculateOrderPricing([{ unitPricePaise: rupeesToPaise(1970), quantity: 1 }]);
    expect(exact2000.totalPaise).toBe(200_000);
    expect(exact2000.requiresHighValueApproval).toBe(false);

    const above2000 = calculateOrderPricing([{ unitPricePaise: rupeesToPaise(1971), quantity: 1 }]);
    expect(above2000.totalPaise).toBe(200_100);
    expect(above2000.requiresHighValueApproval).toBe(true);
  });

  it("estimates ETA using Haversine × 1.3 at 20 km/h", () => {
    const eta = estimateDeliveryEta({
      prepMinutes: 15,
      restaurantCoords: { lat: 13.04221, lng: 77.61355 },
      city: "Bengaluru",
    });
    expect(eta.roadDistanceKm).toBeGreaterThan(eta.straightLineKm);
    expect(eta.totalEtaMinutes).toBe(eta.prepMinutes + eta.travelMinutes);
  });

  it("uses a deterministic synthetic city-center destination only when user coordinates are absent", () => {
    const restaurant = { lat: 13.04221, lng: 77.61355 };
    const fallback = estimateDeliveryEta({
      prepMinutes: 12,
      restaurantCoords: restaurant,
      city: "Bengaluru",
    });
    const explicitTestDestination = estimateDeliveryEta({
      prepMinutes: 12,
      restaurantCoords: restaurant,
      userCoords: CITY_CENTER_COORDS.Bengaluru,
      city: "Bengaluru",
    });

    // City-only evaluation profiles have no address/coordinates. Their ETA must be
    // deterministic and based on the documented simulation point, not a fake address.
    expect(fallback).toEqual(explicitTestDestination);
    expect(fallback.totalEtaMinutes).toBe(fallback.prepMinutes + fallback.travelMinutes);
  });

  it("maps eggetarian and jain diets properly", () => {
    expect(
      checkDishSafety(
        { diet: "eggetarian", allergens: [] },
        { name: "Egg Fried Rice", vegType: "egg", isJainFriendly: false, allergens: ["egg"], allergenInfoStatus: "COMPLETE" },
      ).safe,
    ).toBe(true);

    expect(
      checkDishSafety(
        { diet: "veg", allergens: [] },
        { name: "Egg Fried Rice", vegType: "egg", isJainFriendly: false, allergens: ["egg"], allergenInfoStatus: "COMPLETE" },
      ).safe,
    ).toBe(false);

    expect(
      checkDishSafety(
        { diet: "jain", allergens: [] },
        { name: "Masala Dosa", vegType: "veg", isJainFriendly: false, allergens: [], allergenInfoStatus: "COMPLETE" },
      ).safe,
    ).toBe(false);
  });

  it("fails safely on missing allergen metadata and blocks Fish Fry for fish allergy", () => {
    const unknown = checkDishSafety(
      { diet: "nonveg", allergens: ["peanut"] },
      { name: "Mystery Dish", vegType: "veg", isJainFriendly: false, allergens: [], allergenInfoStatus: "MISSING" },
    );
    expect(unknown.safe).toBe(false);

    const fishFry = checkDishSafety(
      { diet: "nonveg", allergens: ["fish"] },
      { name: "Fish Fry", vegType: "nonveg", isJainFriendly: false, allergens: [], allergenInfoStatus: "COMPLETE" },
    );
    expect(fishFry.safe).toBe(false);
    expect(fishFry.reasons[0]).toContain("conservative fish-allergy policy");
  });

  it("infers UNKNOWN allergenInfoStatus only for fish-named dishes missing 'fish' allergen", () => {
    expect(isFishAllergenMetadataMissing("Fish Fry", [])).toBe(true);
    expect(isFishAllergenMetadataMissing("Fish Fry (Large)", ["gluten"])).toBe(true);
    expect(isFishAllergenMetadataMissing("Fish Fry", ["fish"])).toBe(false);
    expect(isFishAllergenMetadataMissing("Idli Sambar", [])).toBe(false);

    expect(inferAllergenInfoStatus("Fish Fry", [])).toBe("UNKNOWN");
    expect(inferAllergenInfoStatus("Fish Fry", ["fish"])).toBe("COMPLETE");
    expect(inferAllergenInfoStatus("Idli Sambar", [])).toBe("COMPLETE");
  });
});
