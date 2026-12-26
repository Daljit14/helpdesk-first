/**
 * Newer Claude models reject settings that older ones accept, so the request
 * body depends on the model. Guides:
 * platform.claude.com/docs/en/models/haiku-5-5/migration-guide
 * platform.claude.com/docs/en/models/sonnet-5-6/migration-guide
 */
type Family = "classic" | "optional_thinking" | "always_thinking";

function familyFor(model: string): Family {
  if (model.startsWith("claude-haiku-5-5")) return "optional_thinking";
  if (/^claude-(sonnet|opus)-5-[56]/.test(model)) return "always_thinking";
  return "classic";
}

/** Thinking counts toward max_tokens, so short limits need room for it. */
const THINKING_ROOM = 2_048;

export function modelRequest(
  model: string,
  input: { maxTokens: number; temperature?: number; forceTool?: string }
): Record<string, unknown> {
  const family = familyFor(model);
  const forced = input.forceTool
    ? { tool_choice: { type: "tool", name: input.forceTool } }
    : {};
  if (family === "always_thinking") {
    return {
      model,
      max_tokens: input.maxTokens + THINKING_ROOM,
      output_config: { effort: "low" },
      // Forced tools are refused; callers already handle a missing tool call.
      ...(input.forceTool ? { tool_choice: { type: "auto" } } : {}),
    };
  }
  if (family === "optional_thinking") {
    return {
      model,
      // About 30% more tokens for the same text than Haiku 4.5.
      max_tokens: Math.ceil(input.maxTokens * 1.3),
      thinking: { type: "disabled" },
      ...forced,
    };
  }
  return {
    model,
    max_tokens: input.maxTokens,
    ...(input.temperature === undefined
      ? {}
      : { temperature: input.temperature }),
    ...forced,
  };
}
