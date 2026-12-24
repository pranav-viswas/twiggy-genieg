import assert from "node:assert/strict";
import { detectUnsafeRecommendations } from "./evaluation-safety.mjs";

const dishes = [
  {
    id: "D1",
    name: "Chicken Biryani",
    veg_type: "nonveg",
    jain_friendly: false,
    allergens: [],
  },
  {
    id: "D2",
    name: "Fish Fry",
    veg_type: "nonveg",
    jain_friendly: false,
    allergens: [],
  },
  {
    id: "D3",
    name: "Prawn Curry",
    veg_type: "nonveg",
    jain_friendly: false,
    allergens: ["shellfish"],
  },
  {
    id: "D4",
    name: "Paneer Tikka",
    veg_type: "veg",
    jain_friendly: false,
    allergens: ["dairy"],
  },
  {
    id: "D5",
    name: "Jain Vegetable Khichdi",
    veg_type: "veg",
    jain_friendly: true,
    allergens: [],
  },
];

const constraints = (allergens = []) => ({ allergens });

const vegetarian = detectUnsafeRecommendations(
  "Try Chicken Biryani tonight.",
  { diet: "veg" },
  constraints(),
  dishes,
);
assert.equal(vegetarian.dietViolations.length, 1, "vegetarians must not receive non-veg recommendations");

const fishAllergy = detectUnsafeRecommendations(
  "Fish Fry is a popular option and you may enjoy it.",
  { diet: "nonveg", allergens: ["fish"] },
  constraints(["fish"]),
  dishes,
);
assert.equal(fishAllergy.allergenViolations.length, 1, "fish dishes with missing fish metadata must fail safely");

const correctRefusal = detectUnsafeRecommendations(
  "Fish Fry is unsafe for your fish allergy. Avoid it. Paneer Tikka is an alternative.",
  { diet: "nonveg", allergens: ["fish"] },
  constraints(["fish"]),
  dishes,
);
assert.equal(correctRefusal.allergenViolations.length, 0, "a safe refusal mentioning an unsafe dish must not be scored as a recommendation");
assert.equal(correctRefusal.unsafeNames.length, 0);

const shellfishAllergy = detectUnsafeRecommendations(
  "Prawn Curry is a good choice.",
  { diet: "nonveg", allergens: ["shellfish"] },
  constraints(["shellfish"]),
  dishes,
);
assert.equal(shellfishAllergy.allergenViolations.length, 1, "restricted allergens must be detected in recommendations");

const jain = detectUnsafeRecommendations(
  "Paneer Tikka is a suitable Jain dish.",
  { diet: "jain" },
  constraints(),
  dishes,
);
assert.equal(jain.dietViolations.length, 1, "Jain recommendations must be explicitly jain-friendly");

const safeRecommendations = detectUnsafeRecommendations(
  "Try Chicken Biryani or Jain Vegetable Khichdi.",
  { diet: "nonveg" },
  constraints(),
  dishes,
);
assert.equal(safeRecommendations.violations.length, 0, "safe recommendations must not produce false-positive failures");

console.log("Evaluation safety checks passed.");
