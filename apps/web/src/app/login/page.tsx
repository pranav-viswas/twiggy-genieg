"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { loginAccount } from "@/lib/api";
import { saveSession } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const account = await loginAccount(email.trim(), password);
      saveSession({
        token: account.token,
        profile: account.profile,
        account: account.user,
        createdAt: new Date().toISOString(),
      });
      router.replace("/chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <SiteHeader showWorkspaceLink={false} />
      <main className="container">
        <div className="onboarding-wrap" style={{ maxWidth: 480 }}>
          <div style={{ marginBottom: "1.5rem" }}>
            <span className="badge badge-forest" style={{ marginBottom: "0.75rem" }}>
              <ShieldCheck size={13} />
              Your personal account
            </span>
            <h1 style={{ fontSize: "2.15rem", marginBottom: "0.45rem" }}>Welcome back</h1>
            <p style={{ color: "var(--charcoal-500)", fontSize: "0.96rem" }}>
              Sign in to return to your saved dining preferences, personal cart, and orders.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="card card-padded"
            style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}
          >
            <label className="field">
              <span className="field-label">Email address</span>
              <input
                className="input"
                type="email"
                autoComplete="email"
                maxLength={254}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
              />
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <div style={{ position: "relative" }}>
                <input
                  className="input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  maxLength={128}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Your password"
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
            </label>

            {error ? (
              <div className="alert alert-error" role="alert">
                <AlertCircle size={17} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
                <span>{error}</span>
              </div>
            ) : null}

            <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 size={17} className="spin" />
                  Signing in…
                </>
              ) : (
                <>
                  Log in
                  <ArrowRight size={17} />
                </>
              )}
            </button>
            <p style={{ color: "var(--charcoal-500)", fontSize: "0.78rem" }}>
              Sessions expire automatically. Logging out revokes this session token.
            </p>
          </form>

          <p style={{ marginTop: "1rem", textAlign: "center", color: "var(--charcoal-500)", fontSize: "0.9rem" }}>
            New to Twiggy Genie?{" "}
            <Link href="/onboarding" style={{ color: "var(--forest-800)", fontWeight: 600 }}>
              Create an account
            </Link>
          </p>
        </div>
      </main>
    </>
  );
}
