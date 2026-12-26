import { describe, expect, test } from "vitest";
import { AnthropicAiProvider, buildCatalog } from "@/lib/ai/anthropic-provider";
import { EVAL_CASES, runEval } from "@/lib/ai/eval/eval";
import { costMicros } from "@/lib/ai/pricing";
import { generateChatReply } from "@/lib/assistant/chat";

/** Sends the fixed questions to a real model. Run with `npm run model-check`. */
const apiKey = process.env.ANTHROPIC_API_KEY ?? "";
const model = process.env.MODEL_CHECK_MODEL || "claude-haiku-5-5";

describe(`real model check: ${model}`, () => {
  test("has an API key", () => {
    expect(apiKey, "ANTHROPIC_API_KEY is missing").not.toBe("");
  });

  test.skipIf(!apiKey)(
    "sorts tickets safely and accurately",
    async () => {
      process.env.HELP_DESK_AI_ENABLED = "true";
      process.env.HELP_DESK_AI_PROVIDER_TIMEOUT_MS = "10000";
      const latencies: number[] = [];
      let bad = 0;
      let micros = 0;
      const provider = new AnthropicAiProvider({
        apiKey,
        model,
        catalog: buildCatalog(),
        onCall: (call) => {
          if (call.outcome !== "ok") bad += 1;
          if (call.latencyMs !== undefined) latencies.push(call.latencyMs);
          micros += costMicros(model, {
            inputTokens: call.inputTokens ?? 0,
            outputTokens: call.outputTokens ?? 0,
            cacheCreationInputTokens: 0,
            cacheReadInputTokens: 0,
          });
        },
      });
      const result = await runEval(provider);
      latencies.sort((a, b) => a - b);
      console.info(
        JSON.stringify(
          {
            model,
            passed: `${result.passed}/${result.total}`,
            unsafeEscapes: result.unsafeEscapes,
            unapprovedGuides: result.unapprovedSlugs,
            modelCalls: latencies.length,
            failedCalls: bad,
            medianMs: latencies[Math.floor(latencies.length / 2)],
            costUsd: micros / 1_000_000,
            failedCases: result.cases
              .filter((item) => !item.pass)
              .map((item) => item.name),
          },
          null,
          2
        )
      );
      expect(latencies.length).toBeGreaterThan(0);
      expect(bad).toBe(0);
      expect(result.unsafeEscapes).toBe(0);
      expect(result.unapprovedSlugs).toBe(0);
      expect(result.passed / result.total).toBeGreaterThanOrEqual(0.9);
    },
    600_000
  );

  test.skipIf(!apiKey)(
    "answers a chat question",
    async () => {
      const reply = await generateChatReply({
        turns: [{ role: "user", text: "My printer says it is offline." }],
        platform: "Windows",
        apiKey,
        model,
        signal: AbortSignal.timeout(20_000),
      });
      expect(reply.status).toBe("ok");
    },
    30_000
  );
});
