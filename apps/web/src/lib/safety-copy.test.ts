import { describe, expect, it } from "vitest";
import { humanizeSafetyReason, humanizeSafetyReasons } from "./safety-copy.js";

describe("customer-facing safety copy", () => {
  it("explains a vegetarian restriction without leaking implementation fields", () => {
    expect(
      humanizeSafetyReason(
        'Dish "Chettinad Chicken" (veg_type=nonveg, jain_friendly=false) violates diet "veg".',
      ),
    ).toBe("Not suitable for your vegetarian preference.");
  });

  it("names an avoided allergen in plain language", () => {
    expect(
      humanizeSafetyReasons(['Dish "CI Peanut Wrap" contains restricted allergen "peanut".']),
    ).toBe("Contains Peanut, which you asked us to avoid.");
  });

  it("explains incomplete allergen data without exposing enum values", () => {
    expect(
      humanizeSafetyReason('Dish "Fish Fry" has UNKNOWN allergen data; blocked conservatively.'),
    ).toBe("Allergen details are incomplete, so we blocked this dish for your safety.");
  });
});
