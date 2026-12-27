import process from "node:process";
import { GeminiProvider } from "../ai/gemini.provider.js";
import { LlmProviderError, type ConversationMessage, type LlmStreamChunk, type ToolDeclaration } from "../ai/types.js";

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey || apiKey === "your_api_key_here") {
  console.error(
    "Gemini check not run: set GEMINI_API_KEY in the repository-root .env file. Never paste the key into chat or commit it.",
  );
  process.exitCode = 1;
} else {
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-helium";
  const provider = new GeminiProvider({ apiKey, model, defaultTimeoutMs: 50_000 });
  const tool: ToolDeclaration = {
    name: "diagnostic_echo",
    description: "A local diagnostic function that returns the supplied value unchanged.",
    parametersJsonSchema: {
      type: "object",
      properties: { value: { type: "string" } },
      required: ["value"],
      additionalProperties: false,
    },
  };
  const userMessage: ConversationMessage = {
    role: "user",
    text: 'Call diagnostic_echo exactly once with the value "twiggy-genie". Do not answer until you have called the tool.',
  };

  async function collectStream(
    messages: ConversationMessage[],
    systemInstruction: string,
    toolChoice: "AUTO" | "ANY" = "AUTO",
  ) {
    const chunks: LlmStreamChunk[] = [];
    for await (const chunk of provider.generateStream({
      systemInstruction,
      messages,
      tools: [tool],
      toolChoice,
      timeoutMs: 50_000,
    })) {
      chunks.push(chunk);
    }
    return {
      text: chunks
        .filter((chunk): chunk is Extract<LlmStreamChunk, { type: "text_delta" }> => chunk.type === "text_delta")
        .map((chunk) => chunk.delta)
        .join(""),
      toolCalls: chunks
        .filter((chunk): chunk is Extract<LlmStreamChunk, { type: "tool_call" }> => chunk.type === "tool_call")
        .map((chunk) => chunk.toolCall),
    };
  }

  try {
    console.log(`Checking Gemini tool calling with model: ${model}`);

    const first = await collectStream(
      [userMessage],
      "You are running a harmless integration diagnostic. You must call diagnostic_echo exactly once with value twiggy-genie. Do not invent the tool result.",
      "ANY",
    );

    if (first.toolCalls.length !== 1 || first.toolCalls[0]?.name !== "diagnostic_echo") {
      throw new Error("Gemini did not return the expected diagnostic function call.");
    }
    if (first.toolCalls[0].args.value !== "twiggy-genie") {
      throw new Error("Gemini returned unexpected diagnostic tool arguments.");
    }

    const toolCall = first.toolCalls[0];
    const followUpMessages: ConversationMessage[] = [
      userMessage,
      {
        role: "assistant",
        text: first.text,
        toolCalls: [toolCall],
      },
      {
        role: "tool",
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        isError: false,
        result: { echo: "twiggy-genie", ok: true },
      },
    ];

    const second = await collectStream(
      followUpMessages,
      'You are running a harmless integration diagnostic. After receiving the diagnostic_echo tool result, reply exactly: "Twiggy Genie Gemini streaming round-trip passed". Do not call any tools again.',
    );

    if (second.toolCalls.length !== 0 || !second.text.includes("Twiggy Genie Gemini streaming round-trip passed")) {
      throw new Error("Gemini did not complete the second turn after receiving the function response.");
    }

    console.log("PASS: Gemini accepted a tool call, received its result, and completed the follow-up turn. Tool-enabled turns use the API-key-compatible generation path; browser SSE and tool traces remain available.");
    console.log(`Model: ${model}`);
    console.log("No database or commerce endpoints were used.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Gemini diagnostic failure.";
    const transientUpstreamUnavailable =
      error instanceof LlmProviderError &&
      error.code === "PROVIDER_UNAVAILABLE" &&
      [503, 504].includes(error.upstreamStatus ?? 0);

    if (transientUpstreamUnavailable) {
      console.warn(`WARN: Gemini diagnostic did not complete because the upstream returned HTTP ${error.upstreamStatus}. This is not a passing smoke test; continuing to the bounded intent evaluator to capture the actual sample outcomes.`);
      console.warn("Authentication errors and explicit rate-limit/quota errors remain hard failures.");
    } else {
      console.error(`FAIL: ${message}`);
      if (error instanceof LlmProviderError) {
        console.error(`Sanitized upstream status: ${error.upstreamStatus ?? "not supplied"}`);
        console.error(`Sanitized upstream code: ${error.upstreamCode ?? "not supplied"}`);
      }
      console.error("The key itself is never printed. Check model access, API-key restrictions, quota, and the API status code.");
      process.exitCode = 1;
    }
  }
}
