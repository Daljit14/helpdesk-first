import { isUiV2Enabled } from "./ui-v2";

/** Chat-style redesign; builds on UI v2, so both public flags must be "true". */
export const isUiChatEnabled = () =>
  isUiV2Enabled() && process.env.NEXT_PUBLIC_UI_CHAT_ENABLED === "true";
