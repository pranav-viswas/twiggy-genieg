"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Send, Sparkles, Square } from "lucide-react";
import { DiscoveryPanel } from "@/components/DiscoveryPanel";
import { CartPanel } from "@/components/CartPanel";
import { SiteHeader } from "@/components/SiteHeader";
import { ToolTraceCard, type UiToolTrace } from "@/components/ToolTraceCard";
import * as cartApi from "@/lib/cart";
import { streamOrderUpdates } from "@/lib/order";
import type { OrderDto, OrderPreviewDto } from "@/lib/order";
import {
  ApiClientError,
  fetchRestaurantMenu,
  logoutAccount,
  searchRestaurants,
  streamChatTurn,
  type RestaurantMenuResponse,
  type RestaurantSearchItem,
  type RestaurantSearchParams,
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

function toOrderPreviewDto(summary: Record<string, unknown>): OrderPreviewDto | null {
  const restaurant = summary.restaurant;
  if (
    typeof summary.confirmationId !== "string" ||
    typeof summary.cartId !== "string" ||
    typeof summary.cartVersion !== "number" ||
    typeof summary.subtotalPaise !== "number" ||
    typeof summary.deliveryFeePaise !== "number" ||
    typeof summary.taxPaise !== "number" ||
    typeof summary.totalPaise !== "number" ||
    typeof summary.totalRupees !== "number" ||
    typeof summary.etaMinutes !== "number" ||
    typeof summary.expiresAt !== "string" ||
    !Array.isArray(summary.items) ||
    typeof restaurant !== "object" ||
    restaurant === null
  ) {
    return null;
  }
  const venue = restaurant as Record<string, unknown>;
  if (
    typeof venue.id !== "string" ||
    typeof venue.name !== "string" ||
    typeof venue.city !== "string"
  ) {
    return null;
  }
  return summary as unknown as OrderPreviewDto;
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
  const orderTrackingControllersRef = useRef<Map<string, AbortController>>(new Map());
  const toolArgsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [restaurants, setRestaurants] = useState<RestaurantSearchItem[]>([]);
  const [exactMissMessage, setExactMissMessage] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedMenu, setSelectedMenu] = useState<RestaurantMenuResponse | null>(null);
  const [cartRefreshKey, setCartRefreshKey] = useState(0);
  const [cartNotice, setCartNotice] = useState<string | null>(null);
  const [agentPreview, setAgentPreview] = useState<OrderPreviewDto | null>(null);
  const [agentOrderId, setAgentOrderId] = useState<string | null>(null);
  const [agentOrderRefreshKey, setAgentOrderRefreshKey] = useState(0);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);

  const runRestaurantSearch = useCallback(async (
    token: string,
    params?: RestaurantSearchParams,
  ) => {
    setLoadingList(true);
    setListError(null);
    setExactMissMessage(null);
    try {
      const res = await searchRestaurants(token, params);
      setRestaurants(res.restaurants);
      if (res.exactMatchRequested && res.exactMatchFound === false && res.message) {
        setExactMissMessage(res.message);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        router.replace("/login");
        return;
      }
      setRestaurants([]);
      setListError(err instanceof Error ? err.message : "Failed to load restaurants.");
    } finally {
      setLoadingList(false);
    }
  }, [router]);

  const handleAddToCart = useCallback(
    async (dishId: string) => {
      if (!session || addingDishId) return;
      setAddingDishId(dishId);
      setAgentPreview(null);
      setCartNotice(null);
      try {
        const updated = await cartApi.addToCart(session.token, dishId, 1);
        const addedItem = updated.items.find((item) => item.dishId === dishId);
        setCartNotice(`${addedItem?.name ?? "Dish"} added to your cart.`);
        setCartRefreshKey((current) => current + 1);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          clearSession();
          setSession(null);
          router.replace("/login");
          return;
        }
        setCartNotice(err instanceof Error ? err.message : "Could not add this dish to your cart.");
      } finally {
        setAddingDishId(null);
      }
    },
    [session, addingDishId, router],
  );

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
      router.replace("/login");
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

  const startLiveOrderTracking = useCallback((token: string, orderId: string) => {
    orderTrackingControllersRef.current.get(orderId)?.abort();
    const controller = new AbortController();
    orderTrackingControllersRef.current.set(orderId, controller);

    void streamOrderUpdates(token, orderId, controller.signal, (update) => {
      const label = update.status.replaceAll("_", " ").toLowerCase();
      const eventNote = update.events[update.events.length - 1]?.note;
      const content = [
        `Live order update · ${label.charAt(0).toUpperCase() + label.slice(1)}`,
        `Order: ${update.orderId}`,
        `Estimated delivery: ${update.etaMinutes} min`,
        eventNote ? `Update: ${eventNote}` : "",
      ].filter(Boolean).join("\n");
      const messageId = `live-order-${orderId}`;
      setMessages((prev) => {
        const index = prev.findIndex((message) => message.id === messageId);
        if (index < 0) return [...prev, { id: messageId, role: "assistant", content }];
        return prev.map((message) =>
          message.id === messageId ? { ...message, content } : message,
        );
      });
    }).catch((err: unknown) => {
      if (controller.signal.aborted) return;
      const messageId = `live-order-${orderId}`;
      const content = `Live tracking for order ${orderId} disconnected. Reopen the order to refresh its latest status.`;
      setMessages((prev) => {
        const index = prev.findIndex((message) => message.id === messageId);
        if (index < 0) return [...prev, { id: messageId, role: "assistant", content }];
        return prev.map((message) =>
          message.id === messageId ? { ...message, content } : message,
        );
      });
    }).finally(() => {
      if (orderTrackingControllersRef.current.get(orderId) === controller) {
        orderTrackingControllersRef.current.delete(orderId);
      }
    });
  }, []);

  useEffect(() => () => {
    for (const controller of orderTrackingControllersRef.current.values()) controller.abort();
    orderTrackingControllersRef.current.clear();
  }, []);

  const handleResetSession = async () => {
    abortRef.current?.abort();
    for (const controller of orderTrackingControllersRef.current.values()) controller.abort();
    orderTrackingControllersRef.current.clear();
    abortRef.current = null;
    try {
      if (session?.token) await logoutAccount(session.token);
    } catch {
      // Always clear the local session; the server token expires even if logout cannot reach the API.
    } finally {
      clearSession();
      setSession(null);
      setMessages([]);
      setInput("");
      setChatError(null);
      router.push("/");
    }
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
          let resultToolArgs: Record<string, unknown> | undefined;
          if (event.type === "tool_start") {
            toolArgsRef.current.set(event.toolCallId, event.args);
          } else if (event.type === "tool_result") {
            resultToolArgs = toolArgsRef.current.get(event.toolCallId);
            toolArgsRef.current.delete(event.toolCallId);
          } else if (event.type === "tool_error") {
            toolArgsRef.current.delete(event.toolCallId);
          }

          if (event.type === "tool_result") {
            if (event.toolName === "search_restaurants") {
              const args = resultToolArgs ?? {};
              const params: RestaurantSearchParams = {
                ...(typeof args.city === "string"
                  ? { city: args.city as RestaurantSearchParams["city"] }
                  : {}),
                ...(typeof args.query === "string" ? { query: args.query } : {}),
                ...(typeof args.cuisine === "string" ? { cuisine: args.cuisine } : {}),
                ...(typeof args.exactName === "boolean" ? { exactName: args.exactName } : {}),
                ...(typeof args.onlyOpen === "boolean" ? { onlyOpen: args.onlyOpen } : {}),
                ...(typeof args.minSpiceLevel === "number" && Number.isFinite(args.minSpiceLevel)
                  ? { minSpiceLevel: args.minSpiceLevel }
                  : {}),
                ...(typeof args.maxSpiceLevel === "number" && Number.isFinite(args.maxSpiceLevel)
                  ? { maxSpiceLevel: args.maxSpiceLevel }
                  : {}),
                ...(typeof args.maxBudgetRupees === "number" && Number.isFinite(args.maxBudgetRupees)
                  ? { maxBudgetRupees: args.maxBudgetRupees }
                  : {}),
                ...(typeof args.maxEtaMinutes === "number" && Number.isFinite(args.maxEtaMinutes)
                  ? { maxEtaMinutes: args.maxEtaMinutes }
                  : {}),
                ...(typeof args.minRating === "number" && Number.isFinite(args.minRating)
                  ? { minRating: args.minRating }
                  : {}),
              };
              void runRestaurantSearch(session.token, params);
            } else if (event.toolName === "get_menu") {
              const restaurantId = event.summary.restaurantId;
              if (typeof restaurantId === "string") {
                void handleOpenMenu(restaurantId);
              }
            } else if (event.toolName === "add_to_cart" || event.toolName === "view_cart") {
              if (event.toolName === "add_to_cart") setAgentPreview(null);
              setCartRefreshKey((current) => current + 1);
              setCartNotice(
                event.toolName === "add_to_cart"
                  ? "Genie added the selected dish to your cart."
                  : "Genie refreshed your cart.",
              );
            } else if (event.toolName === "preview_order") {
              const preview = toOrderPreviewDto(event.summary);
              if (preview) {
                setAgentPreview(preview);
                setCartNotice("Genie prepared your order preview. Review it in the cart before confirming.");
              } else {
                setCartNotice("Genie prepared an order preview. Refresh the checkout panel to review it.");
              }
            } else if (event.toolName === "place_order") {
              const orderId = event.summary.orderId;
              if (typeof orderId === "string") {
                setAgentPreview(null);
                setAgentOrderId(orderId);
                startLiveOrderTracking(session.token, orderId);
                setAgentOrderRefreshKey((current) => current + 1);
                setCartRefreshKey((current) => current + 1);
                setCartNotice("Genie placed your confirmed order. Your order status is available below.");
              }
            } else if (
              event.toolName === "track_order" ||
              event.toolName === "cancel_order"
            ) {
              const orderId = event.summary.orderId;
              if (typeof orderId === "string") {
                setAgentOrderId(orderId);
                setAgentOrderRefreshKey((current) => current + 1);
              }
            }
          }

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
        router.replace("/login");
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
              <span className="badge badge-neutral">Phase 4C · Discovery</span>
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
            restaurants={restaurants}
            exactMissMessage={exactMissMessage}
            loadingList={loadingList}
            listError={listError}
            selectedMenu={selectedMenu}
            loadingMenu={loadingMenu}
            menuError={menuError}
            onSearch={(q) =>
              void runRestaurantSearch(session.token, q ? { query: q } : undefined)
            }
            onSelectRestaurant={(id) => void handleOpenMenu(id)}
            onAddToCart={(dishId) => void handleAddToCart(dishId)}
            addingDishId={addingDishId}
            onCloseMenu={() => {
              setSelectedMenu(null);
              setMenuError(null);
            }}
          />
          <CartPanel
            token={session.token}
            deliveryAddress={session.profile.address}
            agentPreview={agentPreview}
            agentOrderId={agentOrderId}
            agentOrderRefreshKey={agentOrderRefreshKey}
            onOrderPlaced={(order: OrderDto) => startLiveOrderTracking(session.token, order.id)}
            refreshKey={cartRefreshKey}
            notice={cartNotice}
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
