import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminLoginForm } from "@/components/admin/admin-login-form";
import {
  isAdminDashboardEnabled,
  isGoogleSsoEnabled,
  isMicrosoftSsoEnabled,
} from "@/lib/admin/flags";
import { getTurnstileSiteKey } from "@/lib/auth/captcha";
import { BrandMark } from "@/components/shell/brand-mark";

export const metadata: Metadata = {
  title: "Admin sign in",
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  if (!isAdminDashboardEnabled()) notFound();
  const params = await searchParams;
  const next =
    params.next?.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : "/admin/operations";
  const initialError =
    params.error === "not_staff"
      ? "That account isn't a HelpDesk First staff account. Sign in with an authorized staff account."
      : params.error === "sso"
        ? "Google or Microsoft sign-in didn't complete. Please try again."
        : undefined;
  return (
    <section className="flex flex-1 flex-col items-center justify-center px-6 py-12">
      <div className="hf-rise w-full max-w-md rounded-2xl border border-border bg-card p-7 sm:p-9">
        <BrandMark className="mb-5 h-11 w-11" />
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.01em] sm:text-[32px]">
          Admin sign in
        </h1>
        <p className="mt-2 text-[15px] text-muted-foreground">
          Use your authorized HelpDesk First account.
        </p>
        <div className="mt-6">
          <AdminLoginForm
            next={next}
            googleSsoEnabled={isGoogleSsoEnabled()}
            microsoftSsoEnabled={isMicrosoftSsoEnabled()}
            turnstileSiteKey={getTurnstileSiteKey()}
            initialError={initialError}
          />
        </div>
      </div>
    </section>
  );
}
