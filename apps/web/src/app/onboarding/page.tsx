"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { KNOWN_ALLERGENS, SUPPORTED_CITIES, type SupportedCity, type UserDiet } from "@twiggy/shared";
import { AlertCircle, ArrowRight, Loader2, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { createEvalToken } from "@/lib/api";
import { saveSession } from "@/lib/session";

const DIET_OPTIONS: Array<{ value: UserDiet; label: string; hint: string }> = [
  { value: "veg", label: "Vegetarian", hint: "Plant-based & dairy dishes only" },
  { value: "jain", label: "Jain", hint: "Strictly Jain-friendly vegetarian dishes" },
  { value: "eggetarian", label: "Eggetarian", hint: "Vegetarian dishes plus egg dishes" },
  { value: "nonveg", label: "Non-Vegetarian", hint: "All dishes permitted (allergens still enforced)" },
];

function formatAllergenLabel(allergen: string): string {
  return allergen
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export default function OnboardingPage() {
  const router = useRouter();
  const [diet, setDiet] = useState<UserDiet>("veg");
  const [city, setCity] = useState<SupportedCity>("Bengaluru");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState<string>("500");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (value: string) => {
    setAllergens((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    console.log('HANDLER START');
    setError(null);

    const parsedBudget = budget.trim() ? Number(budget.trim()) : undefined;
    if (parsedBudget !== undefined && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
      console.log('VALIDATION FAILED');
      setError("Budget must be a positive number in rupees, or leave it blank.");
      return;
    }
    console.log('VALIDATION OK');

    setSubmitting(true);
    try {
      const profile = {
        diet,
        allergens,
        city,
        ...(parsedBudget !== undefined ? { budget: parsedBudget } : {}),
      };
      console.log('API REQUEST', profile);
      const token = await createEvalToken(profile);
      console.log('API RESPONSE', !!token);
      saveSession({
        token,
        profile,
        createdAt: new Date().toISOString(),
      });
      console.log('SESSION SAVED');
      router.push("/chat");
      console.log('ROUTER PUSH CALLED');
    } catch (err) {
      console.log('CAUGHT ERROR', err);
      setError(
        err instanceof Error
          ? err.message
          : "Could not start your session. Check that the Twiggy API is running.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <SiteHeader showWorkspaceLink={false} />

      <main className="container">
        <div className="onboarding-wrap">
          <div style={{ marginBottom: "1.5rem" }}>
            <span className="badge badge-forest" style={{ marginBottom: "0.75rem" }}>
              <ShieldCheck size={13} />
              Isolated Session Setup
            </span>
            <h1 style={{ fontSize: "2.15rem", marginBottom: "0.45rem" }}>
              Personalize your dining profile
            </h1>
            <p style={{ color: "var(--charcoal-500)", fontSize: "0.96rem" }}>
              We create a fresh, isolated session token via <code>POST /api/eval/token</code> so
              every restaurant search and menu check strictly enforces your preferences.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="card card-padded" style={{ display: "flex", flexDirection: "column", gap: "1.4rem" }}>
            {/* Diet */}
            <div className="field">
              <span className="field-label">Dietary preference</span>
              <div className="diet-grid" role="radiogroup" aria-label="Dietary preference">
                {DIET_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={diet === option.value}
                    className={`diet-option ${diet === option.value ? "active" : ""}`}
                    onClick={() => setDiet(option.value)}
                  >
                    <strong style={{ fontSize: "0.92rem" }}>{option.label}</strong>
                    <span style={{ fontSize: "0.8rem", color: "var(--charcoal-500)" }}>
                      {option.hint}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Allergens */}
            <div className="field">
              <span className="field-label">Allergens to strictly avoid</span>
              <span className="field-hint">
                Missing or uncertain allergen data (including untagged fish dishes) is blocked
                conservatively.
              </span>
              <div className="chip-grid" style={{ marginTop: "0.2rem" }}>
                {KNOWN_ALLERGENS.map((allergen) => {
                  const active = allergens.includes(allergen);
                  return (
                    <button
                      key={allergen}
                      type="button"
                      className={`chip-btn ${active ? "active" : ""}`}
                      aria-pressed={active}
                      onClick={() => toggleAllergen(allergen)}
                    >
                      {formatAllergenLabel(allergen)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* City & Budget */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: "1rem",
              }}
            >
              <label className="field">
                <span className="field-label">City</span>
                <select
                  className="select"
                  value={city}
                  onChange={(e) => setCity(e.target.value as SupportedCity)}
                >
                  {SUPPORTED_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Max budget (₹, optional)</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="e.g. 500"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                />
                <span className="field-hint">Includes flat ₹30 delivery fee (₹0 GST).</span>
              </label>
            </div>

            {error ? (
              <div className="alert alert-error" role="alert">
                <AlertCircle size={17} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
                <span>{error}</span>
              </div>
            ) : null}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.8rem", color: "var(--charcoal-500)" }}>
                Session token stays in browser <code>sessionStorage</code> for this tab only.
              </span>
              <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={17} className="spin" />
                    Creating session…
                  </>
                ) : (
                  <>
                    Start chatting
                    <ArrowRight size={17} />
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </main>
    </>
  );
}
