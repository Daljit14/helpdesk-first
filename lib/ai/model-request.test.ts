import { describe, expect, test } from "vitest";
import { modelRequest } from "./model-request";

const input = { maxTokens: 700, temperature: 0, forceTool: "classify" };

describe("modelRequest", () => {
  test("leaves the current model's request unchanged", () => {
    expect(modelRequest("claude-haiku-4-5-20251001", input)).toEqual({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 700,
      temperature: 0,
      tool_choice: { type: "tool", name: "classify" },
    });
  });

  test("Haiku 5.5: no temperature, thinking off, forced tool kept", () => {
    expect(modelRequest("claude-haiku-5-5", input)).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 910,
      thinking: { type: "disabled" },
      tool_choice: { type: "tool", name: "classify" },
    });
  });

  test.each(["claude-sonnet-5-6", "claude-opus-5-6"])(
    "%s: no temperature or forced tool, room to think",
    (model) => {
      expect(modelRequest(model, input)).toEqual({
        model,
        max_tokens: 2748,
        output_config: { effort: "low" },
        tool_choice: { type: "auto" },
      });
    }
  );
});
