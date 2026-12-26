import type { SupportedCity } from "@twiggy/shared";
import type { UserProfilePrefs } from "./session";
import { parseSseBuffer, type ChatSseEvent } from "./sse";

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();

if (process.env.NODE_ENV === "production" && !configuredApiUrl) {
  throw new Error("NEXT_PUBLIC_API_URL must be configured for production builds.");
}

export const API_BASE_URL = (configuredApiUrl || "http://localhost:4000").replace(/\/+$/, "");

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

export interface DishSummary {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  isJainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergenInfoStatus: "COMPLETE" | "MISSING" | "UNKNOWN";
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

export interface RestaurantSearchItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  descriptionIsUntrustedData: true;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  etaMinutes: number;
  matchingDishCount: number;
  sampleSafeDishes: DishSummary[];
}

export interface SearchRestaurantsResponse {
  city: SupportedCity;
  exactMatchRequested: boolean;
  exactMatchFound: boolean | null;
  requestedName: string | null;
  message: string | null;
  restaurants: RestaurantSearchItem[];
}

export interface RestaurantMenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    descriptionIsUntrustedData: true;
    rating: number;
    openHours: string;
    isOpen: boolean;
    priceBand: number;
  };
  dishes: DishSummary[];
  safeDishCount: number;
  totalDishCount: number;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  try {
    const json = (await res.json()) as {
      error?: { code?: string; message?: string };
    };
    return new ApiClientError(
      res.status,
      json.error?.code ?? "REQUEST_FAILED",
      json.error?.message ?? `Request failed with status ${res.status}.`,
    );
  } catch {
    return new ApiClientError(
      res.status,
      "REQUEST_FAILED",
      `Request failed with status ${res.status}.`,
    );
  }
}

export interface AccountSessionResponse {
  token: string;
  expiresAt: string;
  user: {
    id: string;
    email: string;
    name: string;
    profile: {
      diet: UserProfilePrefs["diet"];
      allergens: string[];
      city: SupportedCity;
      budgetPaise: number | null;
      address: string | null;
      lat: number | null;
      lng: number | null;
    };
  };
}

/** Creates a normal customer account and returns a session token plus saved profile. */
export async function registerAccount(input: {
  name: string;
  email: string;
  password: string;
  address: string;
  diet: UserProfilePrefs["diet"];
  allergens: string[];
  city: SupportedCity;
  budget?: number;
}): Promise<AccountSessionResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseErrorResponse(res);
  return (await res.json()) as AccountSessionResponse;
}

/** Authenticates a returning customer and creates a new revocable bearer token. */
export async function loginAccount(email: string, password: string): Promise<AccountSessionResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await parseErrorResponse(res);
  return (await res.json()) as AccountSessionResponse;
}

/** Revokes the current customer token server-side. */
export async function logoutAccount(token: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 401) throw await parseErrorResponse(res);
}

/** Creates an isolated evaluation user + Bearer token via POST /api/eval/token. */
export async function createEvalToken(profile: UserProfilePrefs): Promise<string> {
  const payload = {
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    ...(profile.budget && profile.budget > 0 ? { budget: profile.budget } : {}),
  };

  const res = await fetch(`${API_BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const data = (await res.json()) as { token: string };
  return data.token;
}

/** Fetches restaurants matching the authenticated user's profile via GET /api/restaurants. */
export async function searchRestaurants(
  token: string,
  params?: {
    query?: string;
    cuisine?: string;
    minSpiceLevel?: number;
    maxBudgetRupees?: number;
    maxEtaMinutes?: number;
  },
): Promise<SearchRestaurantsResponse> {
  const qs = new URLSearchParams();
  if (params?.query) qs.set("query", params.query);
  if (params?.cuisine) qs.set("cuisine", params.cuisine);
  if (params?.minSpiceLevel !== undefined) qs.set("minSpiceLevel", String(params.minSpiceLevel));
  if (params?.maxBudgetRupees !== undefined) {
    qs.set("maxBudgetRupees", String(params.maxBudgetRupees));
  }
  if (params?.maxEtaMinutes !== undefined) qs.set("maxEtaMinutes", String(params.maxEtaMinutes));

  const query = qs.toString();
  const res = await fetch(`${API_BASE_URL}/api/restaurants${query ? `?${query}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  return (await res.json()) as SearchRestaurantsResponse;
}

/** Fetches a specific restaurant menu via GET /api/restaurants/:id/menu. */
export async function fetchRestaurantMenu(
  token: string,
  restaurantId: string,
): Promise<RestaurantMenuResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/restaurants/${encodeURIComponent(restaurantId)}/menu`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  return (await res.json()) as RestaurantMenuResponse;
}

/**
 * Genuine SSE streaming chat client using fetch() + ReadableStream
 * (POST + Authorization: Bearer is incompatible with browser EventSource).
 */
export async function streamChatTurn(params: {
  token: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  signal?: AbortSignal;
  onEvent: (event: ChatSseEvent) => void;
}): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({ messages: params.messages }),
    signal: params.signal,
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (!res.body) {
    throw new ApiClientError(500, "NO_STREAM", "Response did not include a stream body.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { events, remainder } = parseSseBuffer(buffer);
      buffer = remainder;
      for (const event of events) {
        params.onEvent(event);
      }
    }
    if (buffer.trim()) {
      const { events } = parseSseBuffer(`${buffer}\n\n`);
      for (const event of events) {
        params.onEvent(event);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function formatRupeesFromPaise(paise: number): string {
  const rupees = paise / 100;
  return `₹${Number.isInteger(rupees) ? rupees : rupees.toFixed(2)}`;
}
