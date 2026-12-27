"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { KNOWN_ALLERGENS, SUPPORTED_CITIES, type SupportedCity, type UserDiet } from "@twiggy/shared";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, MapPin, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { registerAccount } from "@/lib/api";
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
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<UserDiet>("veg");
  const [city, setCity] = useState<SupportedCity>("Bengaluru");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState<string>("500");
  const [deliveryPin, setDeliveryPin] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUseCurrentLocation = () => {
    setLocationStatus(null);
    if (!navigator.geolocation) {
      setLocationStatus("Location services are not available in this browser. You can still continue with your address.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setDeliveryPin({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
        setLocationStatus("Delivery pin saved. Genie can now estimate the restaurant-to-door route.");
        setLocating(false);
      },
      (locationError) => {
        setLocationStatus(
          locationError.code === locationError.PERMISSION_DENIED
            ? "Location access was denied. You can still continue with your saved address."
            : "Could not read your location. Try again or continue with your address.",
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
  };

  const toggleAllergen = (value: string) => {
    setAllergens((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedBudget = budget.trim() ? Number(budget.trim()) : undefined;
    if (parsedBudget !== undefined && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
      setError("Budget must be a positive number in rupees, or leave it blank.");
      return;
    }

    setSubmitting(true);
    try {
      const profile = {
        diet,
        allergens,
        city,
        ...(parsedBudget !== undefined ? { budget: parsedBudget } : {}),
        ...(deliveryPin ? { lat: deliveryPin.lat, lng: deliveryPin.lng } : {}),
      };
      const account = await registerAccount({
        name: name.trim(),
        email: email.trim(),
        password,
        address: address.trim(),
        ...profile,
      });
      saveSession({
        token: account.token,
        profile: account.profile,
        account: account.user,
        createdAt: new Date().toISOString(),
      });
      router.push("/chat");
    } catch (err) {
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
              Personal account
            </span>
            <h1 style={{ fontSize: "2.15rem", marginBottom: "0.45rem" }}>
              Create your Twiggy Genie account
            </h1>
            <p style={{ color: "var(--charcoal-500)", fontSize: "0.96rem" }}>
              Create your own secure account. Your profile, cart, and orders stay separate from every other user, and your preferences are enforced on the server.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="card card-padded" style={{ display: "flex", flexDirection: "column", gap: "1.4rem" }}>
            {/* Account credentials */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem" }}>
              <label className="field">
                <span className="field-label">Full name</span>
                <input className="input" type="text" autoComplete="name" minLength={2} maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </label>
              <label className="field">
                <span className="field-label">Email address</span>
                <input className="input" type="email" autoComplete="email" maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Delivery address</span>
              <textarea
                className="textarea"
                rows={2}
                minLength={5}
                maxLength={300}
                required
                autoComplete="street-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Flat / house, street, area, landmark"
              />
              <span className="field-hint">This address is saved to your personal profile for delivery.</span>
            </label>
            <div className="field" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "0.45rem" }}>
              <button type="button" className="btn btn-secondary" onClick={handleUseCurrentLocation} disabled={locating}>
                <MapPin size={16} />
                {locating ? "Getting location…" : deliveryPin ? "Update delivery pin" : "Use my current location"}
              </button>
              <span className="field-hint">Optional. With your permission, we save a map pin to estimate delivery distance and show a route preview. Your typed address remains the delivery address.</span>
              {locationStatus ? <span className="field-hint" role="status">{locationStatus}</span> : null}
            </div>

            <label className="field">
              <span className="field-label">Password</span>
              <div style={{ position: "relative" }}>
                <input
                  className="input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  style={{ width: "100%", paddingRight: "2.75rem" }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  style={{
                    position: "absolute",
                    right: "0.5rem",
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "transparent",
                    border: "none",
                    padding: "0.35rem",
                    cursor: "pointer",
                    color: "var(--charcoal-500)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
              <span className="field-hint">Use at least 8 characters. We store a secure password hash, never your password.</span>
            </label>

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
                Your account is yours. This sign-in stays active in this tab only.
              </span>
              <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={17} className="spin" />
                    Creating session…
                  </>
                ) : (
                  <>
                    Create account & start chatting
                    <ArrowRight size={17} />
                  </>
                )}
              </button>
            </div>
          </form>
          <p style={{ marginTop: "1rem", textAlign: "center", color: "var(--charcoal-500)", fontSize: "0.9rem" }}>
            Already have an account? <a href="/login" style={{ color: "var(--forest-800)", fontWeight: 600 }}>Log in</a>
          </p>
        </div>
      </main>
    </>
  );
}
