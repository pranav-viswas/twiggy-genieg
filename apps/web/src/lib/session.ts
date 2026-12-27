import type { SupportedCity, UserDiet } from "@twiggy/shared";

export interface UserProfilePrefs {
  diet: UserDiet;
  allergens: string[];
  city: SupportedCity;
  address?: string;
  budget?: number;
  lat?: number | null;
  lng?: number | null;
}

export interface StoredSession {
  token: string;
  profile: UserProfilePrefs;
  account?: { id: string; name: string; email: string };
  createdAt: string;
}

const SESSION_KEY = "twiggy_genie_session_v1";
const DRAFT_PROMPT_KEY = "twiggy_genie_draft_prompt_v1";

/**
 * Stores the session token strictly in `sessionStorage` (cleared when the tab closes).
 * Never logs the token or persists it in URLs.
 */
export function saveSession(session: StoredSession): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function loadSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (!parsed.token || !parsed.profile) return null;
    return parsed as StoredSession;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(SESSION_KEY);
}

export function saveDraftPrompt(prompt: string): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(DRAFT_PROMPT_KEY, prompt);
}

export function consumeDraftPrompt(): string | null {
  if (typeof window === "undefined") return null;
  const value = window.sessionStorage.getItem(DRAFT_PROMPT_KEY);
  if (value) window.sessionStorage.removeItem(DRAFT_PROMPT_KEY);
  return value;
}
