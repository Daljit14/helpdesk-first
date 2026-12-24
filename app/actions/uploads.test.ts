// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  createUpload: vi.fn(),
  createSignedUrl: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock("@/lib/supabase/user", () => ({
  getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("@/lib/backend/storage", () => ({
  storage: {
    from: () => ({
      createUpload: mocks.createUpload,
      createSignedUrl: mocks.createSignedUrl,
    }),
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: mocks.maybeSingle,
    };
    return { from: () => query };
  },
}));

import {
  createQuarantineUpload,
  createTicketAttachmentUpload,
  signTicketAttachmentUrl,
} from "./uploads";

const signed = { url: "https://bucket", fields: {} };

describe("browser file access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1" });
    mocks.createUpload.mockResolvedValue({ data: signed, error: null });
    mocks.createSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://signed" },
      error: null,
    });
  });

  test("signs only files directly inside the user's own folder", async () => {
    expect(await signTicketAttachmentUrl("user-1/a.png")).toBe(
      "https://signed"
    );
    for (const path of [
      "user-2/a.png",
      "user-1/../user-2/a.png",
      "user-1/sub/a.png",
      "user-1/",
      "user-1",
      "../user-1/a.png",
      "user-1/..",
    ]) {
      expect(await signTicketAttachmentUrl(path)).toBeNull();
      expect(await createTicketAttachmentUpload(path, "image/png")).toBeNull();
      expect(await createQuarantineUpload(path, "image/png")).toBeNull();
    }
    expect(mocks.createSignedUrl).toHaveBeenCalledTimes(1);
    expect(mocks.createUpload).not.toHaveBeenCalled();
  });

  test("refuses signed-out callers and other file types", async () => {
    expect(
      await createTicketAttachmentUpload("user-1/a.svg", "image/svg+xml")
    ).toBeNull();
    mocks.getCurrentUser.mockResolvedValue(null);
    expect(
      await createTicketAttachmentUpload("user-1/a.png", "image/png")
    ).toBeNull();
    expect(mocks.createUpload).not.toHaveBeenCalled();
  });

  test("quarantine uploads need a started attachment and its exact size", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null });
    expect(
      await createQuarantineUpload("user-1/a.png", "image/png")
    ).toBeNull();
    mocks.maybeSingle.mockResolvedValueOnce({ data: { byte_size: 1234 } });
    expect(await createQuarantineUpload("user-1/a.png", "image/png")).toEqual(
      signed
    );
    expect(mocks.createUpload).toHaveBeenCalledWith(
      "user-1/a.png",
      "image/png",
      1234
    );
  });
});
