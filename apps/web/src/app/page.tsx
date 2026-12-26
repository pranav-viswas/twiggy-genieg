"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Clock,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
  Wallet,
  Eye,
  Lock,
} from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { saveDraftPrompt } from "@/lib/session";

const SAMPLE_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian.",
  "Find me a light Jain lunch in Mumbai with zero garlic or onion dishes.",
  "I want Chinese food, but I am allergic to soy — suggest safe alternatives.",
  "Check whether Spice House 7 exists in Bengaluru without substituting another restaurant.",
];

const SAFETY_FEATURES = [
  {
    icon: ShieldCheck,
    title: "Strict diet & allergen guardrails",
    copy: "Supports Veg, Jain, Eggetarian, and Non-Veg profiles. Missing or unknown allergen data — including untagged fish dishes — fails safely every time.",
  },
  {
    icon: Eye,
    title: "Visible AI tool execution traces",
    copy: "Inspect every search, menu check, and safety decision live as Gemini calls Twiggy Genie's server-validated tools over streaming SSE.",
  },
  {
    icon: Wallet,
    title: "Honest all-in ₹ pricing",
    copy: "Every budget check includes the flat ₹30 delivery fee (₹0 GST) calculated in exact integer paise on the server.",
  },
  {
    icon: Clock,
    title: "Deterministic delivery ETAs",
    copy: "Preparation time plus Haversine road-distance simulation across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.",
  },
  {
    icon: Lock,
    title: "Prompt-injection resistant",
    copy: "Third-party restaurant descriptions are strictly isolated as untrusted data and can never bypass confirmations or redirect your order.",
  },
  {
    icon: UtensilsCrossed,
    title: "Zero silent substitutions",
    copy: "If an exact restaurant name isn't found or a restaurant is closed, Twiggy Genie tells you plainly rather than ordering somewhere else.",
  },
];

export default function LandingPage() {
  const router = useRouter();

  const handleTryPrompt = (prompt: string) => {
    saveDraftPrompt(prompt);
    router.push("/onboarding");
  };

  return (
    <>
      <SiteHeader />

      <main>
        {/* Hero */}
        <section className="hero">
          <div className="container hero-grid">
            <div>
              <div className="hero-eyebrow">
                <span className="badge badge-forest">
                  <Sparkles size={13} />
                  India AI Open · Built with MCP &amp; Gemini
                </span>
              </div>

              <h1 className="hero-title">
                Food discovery that actually respects your diet, budget, and time.
              </h1>

              <p className="hero-subtitle">
                Tell Twiggy Genie what you are craving in plain English. It searches 120 curated
                restaurants and 3,000 dishes across six Indian cities, enforces every allergen rule
                server-side, and shows its work live.
              </p>

              <div className="hero-cta-row">
                <Link href="/onboarding" className="btn btn-primary btn-lg">
                  Create free account
                  <ArrowRight size={17} />
                </Link>
                <Link href="/login" className="btn btn-secondary btn-lg">
                  Log in
                </Link>
              </div>

              <div className="hero-trust-row">
                <span className="hero-trust-item">
                  <ShieldCheck size={15} />
                  Server-verified safety checks
                </span>
                <span className="hero-trust-item">
                  <Wallet size={15} />
                  Flat ₹30 delivery · ₹0 GST
                </span>
                <span className="hero-trust-item">
                  <Clock size={15} />6 Indian cities
                </span>
              </div>
            </div>

            {/* Product Preview Card */}
            <div className="hero-preview-card" aria-label="Sample Twiggy Genie conversation">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingBottom: "0.6rem",
                  borderBottom: "1px solid var(--border-soft)",
                }}
              >
                <span style={{ fontWeight: 600, fontSize: "0.9rem" }}>Twiggy Genie</span>
                <span className="badge badge-forest">VEG · NO PEANUT · ₹300</span>
              </div>

              <div className="preview-bubble preview-bubble-user">
                Something spicy under ₹300 that arrives in 30 minutes, no peanuts, I&apos;m
                vegetarian.
              </div>

              <div className="preview-trace">
                <span>search_restaurants · 3 safe matches</span>
                <span>18 ms</span>
              </div>

              <div className="preview-bubble preview-bubble-ai">
                I found vegetarian, peanut-free options with total cost under ₹300 including the
                flat ₹30 delivery fee. Want to inspect the menu for{" "}
                <strong>Chaat Hub 1</strong>?
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.78rem",
                  color: "var(--charcoal-500)",
                  paddingTop: "0.2rem",
                }}
              >
                <span>Streaming SSE · Gemini</span>
                <span>Review your cart and confirm securely below</span>
              </div>
            </div>
          </div>
        </section>

        {/* How it works / Safety */}
        <section id="how-it-works" className="section">
          <div className="container">
            <div className="section-header" id="safety">
              <h2 className="section-title">Designed for trust, not guesswork</h2>
              <p className="section-subtitle">
                Every constraint is enforced deterministically by our Fastify 5 domain services —
                shared identically across the web app, REST API, and remote MCP server.
              </p>
            </div>

            <div className="features-grid">
              {SAFETY_FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <article key={feature.title} className="card card-padded">
                    <span className="feature-icon" aria-hidden="true">
                      <Icon size={19} />
                    </span>
                    <h3 className="feature-title">{feature.title}</h3>
                    <p className="feature-copy">{feature.copy}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Sample Prompts */}
        <section id="examples" className="section">
          <div className="container">
            <div className="section-header">
              <h2 className="section-title">Try a real request</h2>
              <p className="section-subtitle">
                Pick a prompt below to set up your dining profile and jump straight into streaming
                discovery.
              </p>
            </div>

            <div className="prompt-grid">
              {SAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="prompt-card"
                  onClick={() => handleTryPrompt(prompt)}
                >
                  <span style={{ fontSize: "0.92rem", color: "var(--charcoal-900)" }}>
                    &ldquo;{prompt}&rdquo;
                  </span>
                  <ArrowRight
                    size={16}
                    style={{ color: "var(--forest-700)", flexShrink: 0, marginTop: "0.2rem" }}
                  />
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div
          className="container"
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <span>Twiggy Genie · Secure personal accounts and AI food discovery</span>
          <span>Your dining profile, cart, and orders are kept separate for every account.</span>
        </div>
      </footer>
    </>
  );
}
