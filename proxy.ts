import { NextResponse, type NextRequest } from "next/server";
import { getIssueBySlug } from "@/lib/search";
import { parseIssueRoutePath } from "@/lib/issue-route";
import { isCspNonceReportEnabled, nonceCsp } from "@/lib/security/headers";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  const issueRoute = parseIssueRoutePath(request.nextUrl.pathname);
  if (issueRoute && !getIssueBySlug(issueRoute.slug)) {
    return NextResponse.rewrite(new URL("/not-found", request.url), {
      status: 404,
    });
  }
  if (
    !isCspNonceReportEnabled() ||
    request.nextUrl.pathname.startsWith("/api/")
  )
    return updateSession(request);

  const nonce = btoa(crypto.randomUUID());
  const policy = nonceCsp(nonce);
  // Next.js reads the nonce from this request header and puts it on its own
  // scripts; the root layout reads x-nonce for the theme script.
  request.headers.set("Content-Security-Policy-Report-Only", policy);
  request.headers.set("x-nonce", nonce);
  const response = await updateSession(request);
  response.headers.set("Content-Security-Policy-Report-Only", policy);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|_next/__|api/network-check|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
