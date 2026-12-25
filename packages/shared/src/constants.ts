/**
 * Frozen simulation & domain constants for Twiggy Genie (Phase 0 approved).
 * Single source of truth shared across REST API, MCP server, and web app.
 */

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export const USER_DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type UserDiet = (typeof USER_DIETS)[number];

export const DISH_VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type DishVegType = (typeof DISH_VEG_TYPES)[number];

export const ALLERGEN_INFO_STATUSES = ["COMPLETE", "MISSING", "UNKNOWN"] as const;
export type AllergenInfoStatus = (typeof ALLERGEN_INFO_STATUSES)[number];

/** Frozen pricing rules (all money stored in integer paise: 100 paise = ₹1). */
export const PRICING_RULES = {
  /** Flat delivery fee: ₹30 = 3,000 paise. */
  DELIVERY_FEE_PAISE: 3000,
  /** No separate GST charge in this simulation. */
  GST_RATE: 0,
  /** Explicit user approval required when final payable amount exceeds ₹2,000. */
  HIGH_VALUE_THRESHOLD_PAISE: 200_000,
} as const;

/** Frozen ETA simulation rules. */
export const DELIVERY_SIMULATION = {
  /** Road distance = straight-line Haversine distance × 1.3. */
  ROAD_DISTANCE_FACTOR: 1.3,
  /** Simulated average courier speed: 20 km/hour. */
  SPEED_KM_PER_HOUR: 20,
} as const;

/**
 * Deterministic city-center coordinates used only for ETA simulation when a profile has
 * no explicit user coordinates (notably city-only evaluation-token users). These are
 * synthetic simulation destinations, never postal addresses or asserted customer locations.
 */
export const CITY_CENTER_COORDS: Record<SupportedCity, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

/** Exact frozen MCP tool names — do not rename. */
export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

/** Canonical allergens observed in twiggy_genie_v1 (plus "fish" for conservative safety policy). */
export const KNOWN_ALLERGENS = [
  "peanut",
  "gluten",
  "tree_nut",
  "dairy",
  "soy",
  "egg",
  "shellfish",
  "fish",
] as const;
