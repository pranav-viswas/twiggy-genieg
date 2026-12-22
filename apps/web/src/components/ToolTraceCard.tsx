"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, Wrench } from "lucide-react";

export interface UiToolTrace {
  toolCallId: string;
  toolName: string;
  status: "running" | "done" | "error";
  args: Record<string, unknown>;
  summary?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
}

export function ToolTraceCard({ trace }: { trace: UiToolTrace }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="trace-card">
      <button
        type="button"
        className="trace-card-summary"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontWeight: 500 }}>
          {trace.status === "running" ? (
            <Loader2 size={13} className="spin" style={{ color: "var(--forest-700)" }} />
          ) : trace.status === "error" ? (
            <AlertTriangle size={13} style={{ color: "var(--accent-danger)" }} />
          ) : (
            <CheckCircle2 size={13} style={{ color: "var(--forest-700)" }} />
          )}
          <Wrench size={12} style={{ color: "var(--charcoal-400)" }} />
          <code>{trace.toolName}</code>
        </span>

        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", color: "var(--charcoal-500)" }}>
          {trace.durationMs !== undefined ? <span>{trace.durationMs} ms</span> : null}
          {trace.status === "error" && trace.errorCode ? (
            <span className="badge badge-danger">{trace.errorCode}</span>
          ) : null}
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </span>
      </button>

      {expanded ? (
        <div className="trace-card-body">
          <div style={{ marginBottom: "0.4rem", fontWeight: 600, color: "var(--charcoal-900)" }}>
            Arguments
          </div>
          <pre style={{ margin: "0 0 0.55rem", whiteSpace: "pre-wrap" }}>
            {JSON.stringify(trace.args, null, 2)}
          </pre>

          {trace.status === "done" && trace.summary ? (
            <>
              <div style={{ marginBottom: "0.35rem", fontWeight: 600, color: "var(--forest-800)" }}>
                Result summary
              </div>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {JSON.stringify(trace.summary, null, 2)}
              </pre>
            </>
          ) : null}

          {trace.status === "error" ? (
            <div style={{ color: "var(--accent-danger)" }}>
              <strong>{trace.errorCode ?? "ERROR"}:</strong> {trace.errorMessage}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
