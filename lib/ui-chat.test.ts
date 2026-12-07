import { afterEach, describe, expect, it } from "vitest";
import { isUiChatEnabled } from "./ui-chat";

describe("isUiChatEnabled", () => {
  const v2 = process.env.NEXT_PUBLIC_UI_V2_ENABLED;
  const chat = process.env.NEXT_PUBLIC_UI_CHAT_ENABLED;

  afterEach(() => {
    if (v2 === undefined) delete process.env.NEXT_PUBLIC_UI_V2_ENABLED;
    else process.env.NEXT_PUBLIC_UI_V2_ENABLED = v2;
    if (chat === undefined) delete process.env.NEXT_PUBLIC_UI_CHAT_ENABLED;
    else process.env.NEXT_PUBLIC_UI_CHAT_ENABLED = chat;
  });

  it("is off unless both flags are exactly true", () => {
    delete process.env.NEXT_PUBLIC_UI_V2_ENABLED;
    process.env.NEXT_PUBLIC_UI_CHAT_ENABLED = "true";
    expect(isUiChatEnabled()).toBe(false);
    process.env.NEXT_PUBLIC_UI_V2_ENABLED = "true";
    process.env.NEXT_PUBLIC_UI_CHAT_ENABLED = "TRUE";
    expect(isUiChatEnabled()).toBe(false);
  });

  it("is on when both flags are true", () => {
    process.env.NEXT_PUBLIC_UI_V2_ENABLED = "true";
    process.env.NEXT_PUBLIC_UI_CHAT_ENABLED = "true";
    expect(isUiChatEnabled()).toBe(true);
  });
});
