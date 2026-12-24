"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertCircle, ArrowRight, Loader2 } from "lucide-react";
import { KNOWN_ALLERGENS, SUPPORTED_CITIES, type SupportedCity, type UserDiet } from "@twiggy/shared";
import { SiteHeader } from "@/components/SiteHeader";
import { registerAccount } from "@/lib/api";
import { saveSession } from "@/lib/session";

const DIETS: Array<{ value: UserDiet; label: string }> = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
];

function labelFor(value: string): string {
  return value.split("_").map((part) => part[0]!.toUpperCase() + part.slice(1)).join(" ");
}

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<UserDiet>("veg");
  const [city, setCity] = useState<SupportedCity>("Bengaluru");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");
  const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | null>(null);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (value: string) =>
    setAllergens((current) => current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value]);

  const captureLocation = () => {
    if (!("geolocation" in navigator)) {
      setLocationStatus("This browser does not provide location access. You can still sign up.");
      return;
    }

    setLocationStatus("Waiting for your location permission…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCoordinates({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
        setLocationStatus("Location saved for ETA calculation. Your typed address remains the delivery address.");
      },
      (locationError) => {
        setCoordinates(null);
        const message =
          locationError.code === locationError.PERMISSION_DENIED
            ? "Location permission was denied. You can continue with city-based ETA."
            : locationError.code === locationError.TIMEOUT
              ? "Location request timed out. You can try again or continue without it."
              : "Location is unavailable. You can continue with city-based ETA.";
        setLocationStatus(message);
      },
      { enableHighAccuracy: false, timeout: 12_000, maximumAge: 60_000 },
    );
  };

  const clearLocation = () => {
    setCoordinates(null);
    setLocationStatus("Location removed. ETA will use the deterministic city-center simulation.");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const amount = budget.trim() ? Number(budget) : undefined;
    if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0)) {
      setError("Enter a positive budget or leave it blank.");
      return;
    }
    setBusy(true);
    try {
      const session = await registerAccount({
        name,
        email,
        password,
        address,
        diet,
        city,
        allergens,
        ...(coordinates ? { lat: coordinates.lat, lng: coordinates.lng } : {}),
        ...(amount !== undefined ? { budget: amount } : {}),
      });
      saveSession(session);
      router.replace("/chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create your account.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SiteHeader showWorkspaceLink={false} />
      <main className="container" style={{ maxWidth: 760, paddingTop: "2.5rem", paddingBottom: "4rem" }}>
        <div style={{ marginBottom: "1.4rem" }}>
          <span className="badge badge-forest">Create your Twiggy account</span>
          <h1 style={{ fontSize: "2.1rem", margin: "0.7rem 0 0.4rem" }}>Your preferences, remembered.</h1>
          <p style={{ color: "var(--charcoal-500)" }}>
            Create an account to save your delivery address, dietary profile, allergens and budget.
          </p>
        </div>

        <form className="card card-padded" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem" }}>
            <label className="field">
              <span className="field-label">Full name</span>
              <input className="input" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Email</span>
              <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
          </div>

          <label className="field">
            <span className="field-label">Password</span>
            <input className="input" type="password" autoComplete="new-password" minLength={10} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <span className="field-hint">Use at least 10 characters. Passwords are hashed before storage.</span>
          </label>

          <label className="field">
            <span className="field-label">Delivery address</span>
            <textarea className="textarea" rows={2} autoComplete="street-address" required minLength={5} maxLength={300} placeholder="Flat / house, street, area, landmark" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>

          <div className="field" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "0.55rem" }}>
            <span className="field-label">Delivery ETA location (optional)</span>
            <p className="field-hint">Use your current location to improve ETA estimates. Permission is requested only when you press this button. It does not replace your typed delivery address.</p>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.6rem" }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={captureLocation} disabled={busy}>
                Use my current location
              </button>
              {coordinates ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearLocation} disabled={busy}>
                  Remove location
                </button>
              ) : null}
            </div>
            {locationStatus ? <span className="field-hint" role="status">{locationStatus}</span> : null}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem" }}>
            <label className="field">
              <span className="field-label">City</span>
              <select className="select" value={city} onChange={(e) => setCity(e.target.value as SupportedCity)}>
                {SUPPORTED_CITIES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Dietary preference</span>
              <select className="select" value={diet} onChange={(e) => setDiet(e.target.value as UserDiet)}>
                {DIETS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Default budget (₹)</span>
              <input className="input" type="number" min={1} step={1} placeholder="Optional" value={budget} onChange={(e) => setBudget(e.target.value)} />
              <span className="field-hint">Budget checks include ₹30 delivery.</span>
            </label>
          </div>

          <div className="field">
            <span className="field-label">Allergens to avoid</span>
            <div className="chip-grid">
              {KNOWN_ALLERGENS.map((item) => (
                <button key={item} type="button" className={`chip-btn ${allergens.includes(item) ? "active" : ""}`} aria-pressed={allergens.includes(item)} onClick={() => toggleAllergen(item)}>
                  {labelFor(item)}
                </button>
              ))}
            </div>
            <span className="field-hint">Unknown allergen metadata is handled conservatively.</span>
          </div>

          {error ? <div className="alert alert-error" role="alert"><AlertCircle size={16} />{error}</div> : null}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "1rem" }}>
            <span style={{ color: "var(--charcoal-500)", fontSize: "0.85rem" }}>Already registered? <Link href="/login" style={{ color: "var(--forest-800)", fontWeight: 600 }}>Log in</Link></span>
            <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
              {busy ? <><Loader2 size={17} className="spin" /> Creating account…</> : <>Create account <ArrowRight size={17} /></>}
            </button>
          </div>
        </form>
        <p style={{ marginTop: "1rem", color: "var(--charcoal-500)", fontSize: "0.82rem" }}>
          Evaluators can also use the isolated token flow at <Link href="/onboarding" style={{ color: "var(--forest-800)", fontWeight: 600 }}>evaluation onboarding</Link>.
        </p>
      </main>
    </>
  );
}
