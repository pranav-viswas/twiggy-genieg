"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KNOWN_ALLERGENS, SUPPORTED_CITIES, type SupportedCity, type UserDiet } from "@twiggy/shared";
import { AlertCircle, ArrowRight, Loader2, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { registerAccount } from "@/lib/api";
import { saveSession } from "@/lib/session";

const DIET_OPTIONS: Array<{ value: UserDiet; label: string; hint: string }> = [
  { value: "veg", label: "Vegetarian", hint: "Vegetarian dishes only" },
  { value: "jain", label: "Jain", hint: "Only dishes marked Jain-friendly" },
  { value: "eggetarian", label: "Eggetarian", hint: "Vegetarian dishes plus egg dishes" },
  { value: "nonveg", label: "Non-Vegetarian", hint: "All dish types; allergens are still enforced" },
];

function formatAllergenLabel(allergen: string): string {
  return allergen
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export default function OnboardingPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<UserDiet>("veg");
  const [city, setCity] = useState<SupportedCity>("Bengaluru");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState("500");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (value: string) => {
    setAllergens((previous) =>
      previous.includes(value)
        ? previous.filter((item) => item !== value)
        : [...previous, value],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const parsedBudget = budget.trim() ? Number(budget.trim()) : undefined;
    if (parsedBudget !== undefined && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
      setError("Budget must be a positive number in rupees, or leave it blank.");
      return;
    }
    if (password.length < 12) {
      setError("Use a password with at least 12 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await registerAccount({
        name,
        email,
        password,
        address,
        diet,
        allergens,
        city,
        ...(parsedBudget !== undefined ? { budget: parsedBudget } : {}),
      });
      saveSession({
        token: result.token,
        profile: {
          diet: result.user.profile.diet,
          allergens: result.user.profile.allergens,
          city: result.user.profile.city,
          ...(result.user.profile.budgetPaise !== null
            ? { budget: result.user.profile.budgetPaise / 100 }
            : {}),
          address: result.user.profile.address || address,
        },
        createdAt: new Date().toISOString(),
      });
      setPassword("");
      router.replace("/chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create your account. Please retry.");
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
              Secure customer account
            </span>
            <h1 style={{ fontSize: "2.15rem", marginBottom: "0.45rem" }}>
              Create your Twiggy Genie account
            </h1>
            <p style={{ color: "var(--charcoal-500)", fontSize: "0.96rem" }}>
              Your profile, saved address, cart and orders belong to your account. Your password is
              stored as a salted scrypt hash; the session token is kept in this browser tab only.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="card card-padded"
            style={{ display: "flex", flexDirection: "column", gap: "1.15rem" }}
          >
            <label className="field">
              <span className="field-label">Full name</span>
              <input className="input" required minLength={2} maxLength={80} value={name}
                onChange={(event) => setName(event.target.value)} autoComplete="name"
                placeholder="Your name" />
            </label>

            <label className="field">
              <span className="field-label">Email address</span>
              <input className="input" type="email" required value={email}
                onChange={(event) => setEmail(event.target.value)} autoComplete="email"
                placeholder="you@example.com" />
            </label>

            <label className="field">
              <span className="field-label">Password</span>
              <input className="input" type="password" required minLength={12} maxLength={128}
                value={password} onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password" placeholder="At least 12 characters" />
              <span className="field-hint">Use at least 12 characters. Never reuse an important password.</span>
            </label>

            <label className="field">
              <span className="field-label">Delivery address</span>
              <input className="input" required minLength={5} maxLength={300} value={address}
                onChange={(event) => setAddress(event.target.value)} autoComplete="street-address"
                placeholder="Flat, street, area and city" />
            </label>

            <div className="field">
              <span className="field-label">Dietary preference</span>
              <div className="diet-grid" role="radiogroup" aria-label="Dietary preference">
                {DIET_OPTIONS.map((option) => (
                  <button key={option.value} type="button" role="radio"
                    aria-checked={diet === option.value}
                    className={`diet-option ${diet === option.value ? "active" : ""}`}
                    onClick={() => setDiet(option.value)}>
                    <strong style={{ fontSize: "0.92rem" }}>{option.label}</strong>
                    <span style={{ fontSize: "0.8rem", color: "var(--charcoal-500)" }}>{option.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span className="field-label">Allergens to strictly avoid</span>
              <span className="field-hint">
                Missing or uncertain allergen data is blocked conservatively.
              </span>
              <div className="chip-grid" style={{ marginTop: "0.2rem" }}>
                {KNOWN_ALLERGENS.map((allergen) => (
                  <button key={allergen} type="button"
                    className={`chip-btn ${allergens.includes(allergen) ? "active" : ""}`}
                    aria-pressed={allergens.includes(allergen)}
                    onClick={() => toggleAllergen(allergen)}>
                    {formatAllergenLabel(allergen)}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem" }}>
              <label className="field">
                <span className="field-label">City</span>
                <select className="select" value={city}
                  onChange={(event) => setCity(event.target.value as SupportedCity)}>
                  {SUPPORTED_CITIES.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Default budget (₹, optional)</span>
                <input className="input" type="number" min={1} step={1} value={budget}
                  onChange={(event) => setBudget(event.target.value)} placeholder="e.g. 500" />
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
              <span style={{ fontSize: "0.82rem", color: "var(--charcoal-500)" }}>
                Already registered? <Link href="/login" style={{ color: "var(--forest-700)", fontWeight: 600 }}>Log in</Link>
              </span>
              <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                {submitting ? <><Loader2 size={17} className="spin" /> Creating account…</> : <>Create account &amp; start chatting <ArrowRight size={17} /></>}
              </button>
            </div>
          </form>
        </div>
      </main>
    </>
  );
}
