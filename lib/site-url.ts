function isLocalhost(url: string): boolean {
  return (
    /^localhost(:\d+)?$/i.test(url) || /^127\.\d+\.\d+\.\d+(:\d+)?$/.test(url)
  );
}

export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || "localhost:3000";

  let url = raw.trim();

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    const protocol = isLocalhost(url) ? "http" : "https";
    url = `${protocol}://${url}`;
  }

  return url.replace(/\/$/, "");
}

// Older tickets, guides and emails link to the address used before AWS.
const FORMER_SITE_URL = "https://helpdesk-first.vercel.app";

/** Whether a link points at this app, at its current or former address. */
export function isOwnUrl(url: string): boolean {
  return [getSiteUrl(), FORMER_SITE_URL].some((site) =>
    url.startsWith(`${site}/`)
  );
}
