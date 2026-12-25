"use client";

import Link from "next/link";
import { Leaf } from "lucide-react";

interface SiteHeaderProps {
  onResetSession?: () => void;
  sessionCity?: string;
  sessionDiet?: string;
  showWorkspaceLink?: boolean;
}

export function SiteHeader({
  onResetSession,
  sessionCity,
  sessionDiet,
  showWorkspaceLink = true,
}: SiteHeaderProps) {
  return (
    <header className="site-header">
      <div className="container site-header-inner">
        <Link href="/" className="brand-mark" aria-label="Twiggy Genie home">
          <span className="brand-icon" aria-hidden="true">
            <Leaf size={18} strokeWidth={2.2} />
          </span>
          <span>Twiggy Genie</span>
        </Link>

        <nav className="nav-links" aria-label="Primary navigation">
          <Link href="/#how-it-works" className="nav-link">
            How it works
          </Link>
          <Link href="/#safety" className="nav-link">
            Safety
          </Link>
          <Link href="/#examples" className="nav-link">
            Examples
          </Link>
        </nav>

        <div className="nav-actions">
          {sessionCity && sessionDiet ? (
            <span className="badge badge-forest" title="Active dining profile">
              {sessionDiet.toUpperCase()} · {sessionCity}
            </span>
          ) : null}
          {onResetSession ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onResetSession}>
              Log out
            </button>
          ) : null}
          {showWorkspaceLink ? (
            <>
              <Link href="/login" className="btn btn-ghost btn-sm">
                Log in
              </Link>
              <Link href="/onboarding" className="btn btn-secondary btn-sm">
                Try evaluator flow
              </Link>
              <Link href="/signup" className="btn btn-primary btn-sm">
                Create account
              </Link>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
