"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Send, Sparkles, Square } from "lucide-react";
import { DiscoveryPanel } from "@/components/DiscoveryPanel";
import { CartPanel } from "@/components/CartPanel";
import type { OrderDto } from "@/lib/order";
import { SiteHeader } from "@/components/SiteHeader";
import { ToolTraceCard, type UiToolTrace } from "@/components/ToolTraceCard";
import {
  ApiClientError,
  fetchRestaurantMenu,
  searchRestaurants,
  streamChatTurn,
  logoutAccount,
  type RestaurantMenuResponse,
  type RestaurantSearchItem,
} from "@/lib/api";
import {
  clearSession,
  consumeDraftPrompt,
  loadSession,
  type StoredSession,
} from "@/lib/session";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  traces?: UiToolTrace[];
  isStreaming?: boolean;
  error?: string;
}

const STARTER_SUGGESTIONS = [
  "Something spicy under ₹300 that arrives in 30 minutes",
  "Show me top-rated safe restaurants near me",
  "Search for Spice House 7",
];

export default function ChatWorkspacePage() {
  const router = useRouter();
  const [session, setSession] = useState<StoredSession | null>(null);
  const [ready, setReady] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [restaurants, setRestaurants] = useState<RestaurantSearchItem[]>([]);
  const [exactMissMessage, setExactMissMessage] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [cartRefreshKey, setCartRefreshKey] = useState(0);
  const [previewRequestKey, setPreviewRequestKey] = useState(0);

  const [selectedMenu, setSelectedMenu] = useState<RestaurantMenuResponse | null>(null);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);

  const runRestaurantSearch = useCallback(async (token: string, filters?: { query?: string; minSpiceLevel?: number; maxBudgetRupees?: number; maxEtaMinutes?: number }) => {
    setLoadingList(true);
    setListError(null);
    setExactMissMessage(null);
    try {
      const res = await searchRestaurants(token, filters);
      setRestaurants(res.restaurants);
      if (res.exactMatchRequested && res.exactMatchFound === false && res.message) {
        setExactMissMessage(res.message);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        router.replace("/onboarding");
        return;
      }
      setListError(err instanceof Error ? err.message : "Failed to load restaurants.");
    } finally {
      setLoadingList(false);
    }
  }, [router]);

  const handleOpenMenu = useCallback(
    async (restaurantId: string) => {
      if (!session) return;
      setLoadingMenu(true);
      setMenuError(null);
      setSelectedMenu(null);
      try {
        const menu = await fetchRestaurantMenu(session.token, restaurantId);
        setSelectedMenu(menu);
      } catch (err) {
        setMenuError(err instanceof Error ? err.message : "Failed to load menu.");
      } finally {
        setLoadingMenu(false);
      }
    },
    [session],
  );

  useEffect(() => {
    const existing = loadSession();
    if (!existing) {
      router.replace("/onboarding");
      return;
    }
    setSession(existing);
    setReady(true);

    const draft = consumeDraftPrompt();
    if (draft) {
      setInput(draft);
    }
    void runRestaurantSearch(existing.token);
  }, [router, runRestaurantSearch]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleResetSession = () => {
    if (session?.token) void logoutAccount(session.token).catch(() => undefined);
    abortRef.current?.abort();
    abortRef.current = null;
    clearSession();
    setSession(null);
    setMessages([]);
    setInput("");
    setChatError(null);
    router.push("/");
  };

  const handleStopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || !session || isStreaming) return;

    setChatError(null);
    setInput("");

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
    };
    const assistantId = `a-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      traces: [],
      isStreaming: true,
    };

    const apiHistory = [...messages, userMsg]
      .slice(-20)
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChatTurn({
        token: session.token,
        messages: apiHistory,
        signal: controller.signal,
        onEvent: (event) => {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;

              switch (event.type) {
                case "text_delta":
                  return { ...m, content: m.content + event.delta };

                case "tool_start":
                  return {
                    ...m,
                    traces: [
                      ...(m.traces ?? []),
                      {
                        toolCallId: event.toolCallId,
                        toolName: event.toolName,
                        status: "running",
                        args: event.args,
                      },
                    ],
                  };

                case "tool_result": {
                  if (event.toolName === "search_restaurants") {
                    const args = m.traces?.find((t) => t.toolCallId === event.toolCallId)?.args ?? {};
                    void runRestaurantSearch(session.token, {
                      ...(typeof args.query === "string" ? { query: args.query } : {}),
                      ...(typeof args.minSpiceLevel === "number" ? { minSpiceLevel: args.minSpiceLevel } : {}),
                      ...(typeof args.maxBudgetRupees === "number" ? { maxBudgetRupees: args.maxBudgetRupees } : {}),
                      ...(typeof args.maxEtaMinutes === "number" ? { maxEtaMinutes: args.maxEtaMinutes } : {}),
                    });
                  } else if (event.toolName === "add_to_cart" || event.toolName === "view_cart") {
                    setCartRefreshKey((value) => value + 1);
                  } else if (event.toolName === "preview_order") {
                    setPreviewRequestKey((value) => value + 1);
                  } else if (event.toolName === "get_menu") {
                    const rid = event.summary.restaurantId;
                    if (typeof rid === "string") {
                      void handleOpenMenu(rid);
                    }
                  }

                  return {
                    ...m,
                    traces: (m.traces ?? []).map((t) =>
                      t.toolCallId === event.toolCallId
                        ? {
                            ...t,
                            status: "done",
                            summary: event.summary,
                            durationMs: event.durationMs,
                          }
                        : t,
                    ),
                  };
                }

                case "tool_error":
                  return {
                    ...m,
                    traces: (m.traces ?? []).map((t) =>
                      t.toolCallId === event.toolCallId
                        ? {
                            ...t,
                            status: "error",
                            errorCode: event.errorCode,
                            errorMessage: event.message,
                            durationMs: event.durationMs,
                          }
                        : t,
                    ),
                  };

                case "message_complete":
                  return {
                    ...m,
                    content: m.content || event.reply,
                    isStreaming: false,
                  };

                case "error":
                  return {
                    ...m,
                    isStreaming: false,
                    error: `${event.code}: ${event.message}`,
                  };

                default:
                  return m;
              }
            }),
          );
        },
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m)),
        );
      } else if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        router.replace("/onboarding");
      } else {
        const message = err instanceof Error ? err.message : "Streaming chat failed.";
        setChatError(message);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, isStreaming: false, error: message } : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleOrderUpdate = (order: OrderDto) => {
    const messageId = `order-${order.id}-${order.status}`;
    const labels: Record<string, string> = {
      PLACED: "Order placed. The restaurant has received it.",
      ACCEPTED: "The restaurant accepted your order.",
      CONFIRMED: "Your order is confirmed.",
      PREPARING: "Your food is being prepared.",
      OUT_FOR_DELIVERY: "Your order is out for delivery.",
      DELIVERED: "Your order has been delivered.",
      CANCELLED: "Your order was cancelled.",
    };
    setMessages((previous) => {
      if (previous.some((message) => message.id === messageId)) return previous;
      return [
        ...previous,
        {
          id: messageId,
          role: "assistant",
          content: `Live order update · ${order.id}: ${labels[order.status] ?? order.status}`,
        },
      ];
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  if (!ready || !session) {
    return (
      <>
        <SiteHeader showWorkspaceLink={false} />
        <main className="container" style={{ padding: "4rem 0", textAlign: "center" }}>
          <Loader2 size={24} className="spin" style={{ color: "var(--forest-700)" }} />
          <p style={{ marginTop: "0.75rem", color: "var(--charcoal-500)" }}>
            Loading your dining session…
          </p>
        </main>
      </>
    );
  }

  return (
    <>
      <SiteHeader
        showWorkspaceLink={false}
        sessionCity={session.profile.city}
        sessionDiet={session.profile.diet}
        onResetSession={handleResetSession}
      />

      <main className="container">
        <div className="workspace-grid">
          {/* Left: Streaming Chat */}
          <section className="chat-panel" aria-label="Twiggy Genie AI chat">
            <div className="chat-header">
              <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                <Sparkles size={17} style={{ color: "var(--forest-700)" }} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: "0.94rem" }}>Twiggy Genie</div>
                  <div style={{ fontSize: "0.76rem", color: "var(--charcoal-500)" }}>
                    {session.profile.allergens.length > 0
                      ? `Avoiding: ${session.profile.allergens.join(", ")}`
                      : "No allergen exclusions"}
                    {session.profile.budget ? ` · Budget: ₹${session.profile.budget}` : ""}
                  </div>
                </div>
              </div>
              <span className="badge badge-neutral">Live ordering workspace</span>
            </div>

            <div className="chat-messages" ref={scrollRef}>
              {messages.length === 0 ? (
                <div
                  style={{
                    margin: "auto",
                    maxWidth: 460,
                    textAlign: "center",
                    display: "flex",
                    flexDirection: "column",
                    gap: "1rem",
                    alignItems: "center",
                  }}
                >
                  <h2 style={{ fontSize: "1.55rem" }}>What are you craving today?</h2>
                  <p style={{ fontSize: "0.9rem", color: "var(--charcoal-500)" }}>
                    Ask naturally in plain English. Every tool call is validated server-side and
                    shown transparently inline.
                  </p>
                  <div className="chip-grid" style={{ justifyContent: "center" }}>
                    {STARTER_SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="chip-btn"
                        onClick={() => void sendMessage(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`msg-row ${msg.role === "user" ? "msg-row-user" : "msg-row-assistant"}`}
                >
                  {msg.traces && msg.traces.length > 0 ? (
                    <div className="trace-list">
                      {msg.traces.map((trace) => (
                        <ToolTraceCard key={trace.toolCallId} trace={trace} />
                      ))}
                    </div>
                  ) : null}

                  {msg.content || msg.isStreaming ? (
                    <div
                      className={`msg-bubble ${
                        msg.role === "user" ? "msg-bubble-user" : "msg-bubble-assistant"
                      }`}
                    >
                      {msg.content || (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.45rem",
                            color: "var(--charcoal-500)",
                          }}
                        >
                          <Loader2 size={14} className="spin" />
                          Thinking…
                        </span>
                      )}
                    </div>
                  ) : null}

                  {msg.error ? (
                    <div className="alert alert-error" style={{ maxWidth: "84%" }}>
                      <AlertCircle size={15} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
                      <span>{msg.error}</span>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            {chatError ? (
              <div style={{ padding: "0 1rem 0.5rem" }}>
                <div className="alert alert-error" role="alert">
                  <AlertCircle size={15} style={{ flexShrink: 0 }} />
                  <span>{chatError}</span>
                </div>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="chat-composer">
              <textarea
                className="chat-composer-input"
                rows={1}
                placeholder="Ask for spicy veg under ₹300, Jain lunch, or a restaurant menu…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(input);
                  }
                }}
                disabled={isStreaming}
              />
              {isStreaming ? (
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  onClick={handleStopStream}
                  aria-label="Stop streaming"
                >
                  <Square size={15} />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!input.trim()}
                  aria-label="Send message"
                >
                  <Send size={15} />
                  Send
                </button>
              )}
            </form>
          </section>

          {/* Right: Live Restaurant & Menu Discovery */}
          <DiscoveryPanel
            city={session.profile.city}
            token={session.token}
            onCartChanged={() => setCartRefreshKey((value) => value + 1)}
            restaurants={restaurants}
            exactMissMessage={exactMissMessage}
            loadingList={loadingList}
            listError={listError}
            selectedMenu={selectedMenu}
            loadingMenu={loadingMenu}
            menuError={menuError}
            onSearch={(q) => void runRestaurantSearch(session.token, q ? { query: q } : undefined)}
            onSelectRestaurant={(id) => void handleOpenMenu(id)}
            onCloseMenu={() => {
              setSelectedMenu(null);
              setMenuError(null);
            }}
          />
          <CartPanel
            token={session.token}
            refreshKey={cartRefreshKey}
            previewRequestKey={previewRequestKey}
            defaultDeliveryAddress={session.profile.address ?? ""}
            onOrderUpdate={handleOrderUpdate}
            onUnauthorized={() => {
              abortRef.current?.abort();
              abortRef.current = null;
              clearSession();
              setSession(null);
              router.replace("/login");
            }}
          />
        </div>
      </main>
    </>
  );
}
