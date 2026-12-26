"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Loader2, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { loginAccount } from "@/lib/api";
import { saveSession } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await loginAccount(email, password);
      saveSession({
        token: result.token,
        profile: {
          diet: result.user.profile.diet,
          allergens: result.user.profile.allergens,
          city: result.user.profile.city,
          ...(result.user.profile.budgetPaise !== null
            ? { budget: result.user.profile.budgetPaise / 100 }
            : {}),
          ...(result.user.profile.address ? { address: result.user.profile.address } : {}),
        },
        createdAt: new Date().toISOString(),
      });
      setPassword("");
      router.replace("/chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log in. Check your details and retry.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <SiteHeader showWorkspaceLink={false} />
      <main className="container">
        <div className="onboarding-wrap" style={{ maxWidth: 560 }}>
          <div style={{ marginBottom: "1.5rem" }}>
            <span className="badge badge-forest" style={{ marginBottom: "0.75rem" }}>
              <ShieldCheck size={13} />
              Returning customer
            </span>
            <h1 style={{ fontSize: "2.15rem", marginBottom: "0.45rem" }}>Welcome back</h1>
            <p style={{ color: "var(--charcoal-500)", fontSize: "0.96rem" }}>
              Log in to restore your saved dining profile and access your own cart and order history.
            </p>
          </div>
          <form onSubmit={handleSubmit} className="card card-padded"
            style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}>
            <label className="field">
              <span className="field-label">Email address</span>
              <input className="input" type="email" required autoComplete="email"
                value={email} onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com" />
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <input className="input" type="password" required autoComplete="current-password"
                value={password} onChange={(event) => setPassword(event.target.value)}
                placeholder="Your password" />
            </label>
            {error ? (
              <div className="alert alert-error" role="alert">
                <AlertCircle size={17} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            ) : null}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.82rem", color: "var(--charcoal-500)" }}>
                New to Twiggy Genie? <Link href="/onboarding" style={{ color: "var(--forest-700)", fontWeight: 600 }}>Create account</Link>
              </span>
              <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                {submitting ? <><Loader2 size={17} className="spin" /> Logging in…</> : <>Log in <ArrowRight size={17} /></>}
              </button>
            </div>
          </form>
        </div>
      </main>
    </>
  );
}
