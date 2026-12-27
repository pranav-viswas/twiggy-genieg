import process from "node:process";
import { GeminiProvider } from "../ai/gemini.provider.js";
import type { ConversationMessage, ToolDeclaration } from "../ai/types.js";

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey || apiKey === "your_api_key_here") {
  console.error(
    "Gemini check not run: set GEMINI_API_KEY in the repository-root .env file. Never paste the key into chat or commit it.",
  );
  process.exitCode = 1;
} else {
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-helium";
  const rawTimeout = process.env.GEMINI_REQUEST_TIMEOUT_MS?.trim();
  const parsedTimeout = rawTimeout ? Number(rawTimeout) : NaN;
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 5_000 && parsedTimeout <= 240_000
      ? Math.floor(parsedTimeout)
      : 90_000;
  const provider = new GeminiProvider({ apiKey, model, defaultTimeoutMs: timeoutMs });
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

  try {
    console.log(`Checking Gemini connectivity and tool calling with model: ${model}`);

    const first = await provider.generate({
      systemInstruction:
        "You are running a harmless integration diagnostic. You must call diagnostic_echo exactly once with value twiggy-genie. Do not invent the tool result.",
      messages: [userMessage],
      tools: [tool],
      toolChoice: "ANY",
      timeoutMs,
    });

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
        text: first.text ?? "",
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

    const second = await provider.generate({
      systemInstruction:
        'You are running a harmless integration diagnostic. After receiving the diagnostic_echo tool result, reply exactly: "Twiggy Genie Gemini tool round-trip passed". Do not call any tools again.',
      messages: followUpMessages,
      tools: [tool],
      toolChoice: "AUTO",
      timeoutMs,
    });

    if (second.toolCalls.length !== 0 || !second.text?.includes("Twiggy Genie Gemini tool round-trip passed")) {
      throw new Error("Gemini did not complete the second turn after receiving the function response.");
    }

    console.log("PASS: Gemini accepted a tool call, received its result, and completed the follow-up turn.");
    console.log(`Model: ${model}`);
    console.log("No database or commerce endpoints were used.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Gemini diagnostic failure.";
    console.error(`FAIL: ${message}`);
    console.error("The key itself is never printed. Check model access, API-key restrictions, quota, and the API status code.");
    process.exitCode = 1;
  }
}
