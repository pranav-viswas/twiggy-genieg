"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertCircle, ArrowRight, Loader2 } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { loginAccount } from "@/lib/api";
import { saveSession } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const session = await loginAccount({ email, password });
      saveSession(session);
      router.replace("/chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log in.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SiteHeader showWorkspaceLink={false} />
      <main className="container" style={{ maxWidth: 520, paddingTop: "3rem", paddingBottom: "4rem" }}>
        <div style={{ marginBottom: "1.4rem" }}>
          <span className="badge badge-forest">Welcome back</span>
          <h1 style={{ fontSize: "2.1rem", margin: "0.7rem 0 0.4rem" }}>Log in to Twiggy Genie</h1>
          <p style={{ color: "var(--charcoal-500)" }}>Your saved address and dining preferences will be restored.</p>
        </div>
        <form className="card card-padded" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <label className="field">
            <span className="field-label">Email</span>
            <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error ? <div className="alert alert-error" role="alert"><AlertCircle size={16} />{error}</div> : null}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "1rem" }}>
            <span style={{ color: "var(--charcoal-500)", fontSize: "0.85rem" }}>New here? <Link href="/signup" style={{ color: "var(--forest-800)", fontWeight: 600 }}>Create an account</Link></span>
            <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
              {busy ? <><Loader2 size={17} className="spin" /> Logging in…</> : <>Log in <ArrowRight size={17} /></>}
            </button>
          </div>
        </form>
      </main>
    </>
  );
}
