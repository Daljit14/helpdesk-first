"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import {
  ArrowUp,
  Camera,
  ChevronDown,
  KeyRound,
  Lock,
  Printer,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import { SAFE_USE_WARNING } from "@/lib/ui-copy";
import { useMagnetic } from "@/lib/use-magnetic";
import { normalizePlatform, platformSlug } from "@/lib/platform";
import { CATEGORIES, ISSUES, type Device } from "@/lib/issues";

const POPULAR_IDS = [
  "wifi-disconnecting",
  "printer-offline",
  "forgot-password",
  "slow-computer",
  "camera-mic-not-working",
  "no-internet",
];

const SUGGESTIONS: { label: string; query: string; icon: LucideIcon }[] = [
  {
    label: "Wi-Fi keeps dropping",
    query: "My Wi-Fi keeps dropping",
    icon: Wifi,
  },
  { label: "Printer offline", query: "My printer says offline", icon: Printer },
  { label: "Forgot password", query: "I forgot my password", icon: KeyRound },
  {
    label: "Camera not working",
    query: "My camera is not working in meetings",
    icon: Camera,
  },
  { label: "VPN won't connect", query: "My VPN won't connect", icon: Lock },
];

const CATEGORY_HINTS: Record<string, string> = {
  computer: "Slow, frozen, won’t start",
  network: "No internet, dropping",
  printer: "Offline, jams, queue",
  email: "Not syncing, can’t send",
  software: "Crashes, updates",
  audio: "No sound, mic, camera",
  accounts: "Passwords, sign-in",
  files: "Missing, sync, storage",
};

const DEVICE_OPTIONS: Device[] = ["Windows", "Mac", "iOS", "Android", "Other"];

const DEVICE_CARDS: { device: Device; hint: string }[] = [
  { device: "Windows", hint: "PCs & laptops" },
  { device: "Mac", hint: "MacBook, iMac" },
  { device: "iOS", hint: "iPhone & iPad" },
  { device: "Android", hint: "Phones & tablets" },
];

const STEPS = [
  { title: "Describe it", text: "Tell us what’s wrong in your own words." },
  { title: "Follow safe steps", text: "Get approved, step-by-step guides." },
  {
    title: "Get a person",
    text: "Still stuck? Hand off with your notes attached.",
  },
];

const SELF_CHECKS = [
  { label: "Check my connection", href: "/tools" },
  { label: "Test camera & mic", href: "/tools" },
  { label: "Free up storage", href: "/issues/low-storage" },
  { label: "System status", href: "/status" },
];

const DRAFT_KEY = "hf-chat-start";

export function HomeChat({
  initialQuery = "",
  initialPlatform = "",
}: {
  initialQuery?: string;
  initialPlatform?: string;
}) {
  const router = useRouter();
  // True while the assistant page is loading after "Get help", so the send
  // button turns into a spinner instead of looking like nothing happened.
  const [sending, startSending] = useTransition();
  const sendRef = useMagnetic<HTMLButtonElement>();
  const [problem, setProblem] = useState(initialQuery);
  const [device, setDevice] = useState<Device | "">(
    normalizePlatform(initialPlatform) ?? ""
  );
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canSubmit = problem.trim().length > 0;

  useEffect(() => {
    if (initialQuery || initialPlatform) return;
    try {
      const saved = sessionStorage.getItem(DRAFT_KEY);
      if (!saved) return;
      const value = JSON.parse(saved) as { problem?: string; device?: string };
      queueMicrotask(() => {
        setProblem(value.problem ?? "");
        setDevice(normalizePlatform(value.device ?? "") ?? "");
      });
    } catch {
      // Storage blocked or draft unreadable; start empty.
    }
  }, [initialQuery, initialPlatform]);

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ problem, device }));
    } catch {
      // Storage blocked; drafts just won't survive a reload.
    }
  }, [problem, device]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [problem]);

  function assistantHref(text: string, intent = "solve") {
    const params = new URLSearchParams({ q: text.trim(), intent });
    if (device) params.set("platform", platformSlug(device));
    return `/assistant?${params.toString()}`;
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSubmit || sending) return;
    const href = assistantHref(problem);
    startSending(() => router.push(href));
  }

  const popular = POPULAR_IDS.map((id) =>
    ISSUES.find((issue) => issue.id === id)
  ).filter((issue) => issue !== undefined);

  return (
    <div className="hfc-home">
      <section className="hfc-hero" aria-labelledby="hfc-hero-heading">
        <div className="hfc-container hfc-hero-inner">
          <h1 id="hfc-hero-heading">What can we help you fix?</h1>
          <p className="hfc-lead">
            Describe the problem in your own words. We’ll find a safe, approved
            fix — or get you to a person.
          </p>
          <form className="hfc-composer" onSubmit={submit} role="search">
            <label htmlFor="hfc-problem" className="sr-only">
              Describe your problem
            </label>
            <textarea
              id="hfc-problem"
              ref={inputRef}
              rows={1}
              value={problem}
              placeholder="e.g. My laptop won’t connect to the office Wi-Fi"
              enterKeyHint="send"
              onChange={(event) => setProblem(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            <div className="hfc-composer-row">
              <span className="hfc-chip-select">
                <span>{device || "Any device"}</span>
                <ChevronDown aria-hidden size={16} />
                <select
                  aria-label="Device"
                  value={device}
                  onChange={(event) =>
                    setDevice(event.target.value as Device | "")
                  }
                >
                  <option value="">Any device</option>
                  {DEVICE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </span>
              <span className="hfc-spacer" />
              <button
                ref={sendRef}
                type="submit"
                className="hfc-send-btn hf-magnetic"
                aria-label="Get help"
                aria-busy={sending || undefined}
                data-sending={sending || undefined}
                disabled={!canSubmit || sending}
              >
                <ArrowUp aria-hidden size={18} className="hfc-send-arrow" />
                <span aria-hidden="true" className="hfc-send-spinner" />
              </button>
            </div>
          </form>
          <p className="hfc-disclaimer">{SAFE_USE_WARNING}</p>
          <ul className="hfc-suggestions" aria-label="Common problems">
            {SUGGESTIONS.map(({ label, query, icon: Icon }) => (
              <li key={label}>
                <Link href={assistantHref(query)} className="hfc-suggestion">
                  <Icon aria-hidden size={16} />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="hfc-container">
        <section className="hfc-section" aria-labelledby="hfc-popular">
          <div className="hfc-section-head">
            <h2 id="hfc-popular">Popular solutions</h2>
            <Link href="/browse">See all</Link>
          </div>
          <ul className="hfc-grid">
            {popular.map((issue) => (
              <li key={issue.id}>
                <Link href={`/issues/${issue.id}`} className="hfc-card">
                  <div>
                    <h3>{issue.title}</h3>
                    <p>{issue.symptoms[0]}</p>
                    <div className="hfc-meta">
                      <span>{issue.time}</span>
                      <span className="hfc-risk" data-risk={issue.risk}>
                        {issue.risk} risk
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="hfc-section" aria-labelledby="hfc-categories">
          <div className="hfc-section-head">
            <h2 id="hfc-categories">Browse by category</h2>
            <Link href="/browse">All categories</Link>
          </div>
          <ul className="hfc-cat-grid">
            {CATEGORIES.filter((category) => category.id in CATEGORY_HINTS).map(
              (category) => (
                <li key={category.id}>
                  <Link
                    href={`/browse?category=${category.id}`}
                    className="hfc-cat"
                  >
                    <strong>{category.label}</strong>
                    <span>{CATEGORY_HINTS[category.id]}</span>
                  </Link>
                </li>
              )
            )}
          </ul>
        </section>

        <section className="hfc-section" aria-labelledby="hfc-devices">
          <div className="hfc-section-head">
            <h2 id="hfc-devices">Browse by device</h2>
            <Link href="/browse?platform=other">Other devices</Link>
          </div>
          <ul className="hfc-cat-grid">
            {DEVICE_CARDS.map(({ device: name, hint }) => (
              <li key={name}>
                <Link
                  href={`/browse?platform=${platformSlug(name)}`}
                  className="hfc-cat"
                >
                  <strong>{name}</strong>
                  <span>{hint}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="hfc-section" aria-labelledby="hfc-how">
          <div className="hfc-section-head">
            <h2 id="hfc-how">How HelpDesk First works</h2>
          </div>
          <ol className="hfc-steps">
            {STEPS.map((step, index) => (
              <li key={step.title} className="hfc-step">
                <b aria-hidden>{index + 1}</b>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="hfc-section" aria-labelledby="hfc-checks">
          <div className="hfc-section-head">
            <h2 id="hfc-checks">Quick self-checks</h2>
            <Link href="/tools">Toolkit</Link>
          </div>
          <ul className="hfc-tools">
            {SELF_CHECKS.map((check) => (
              <li key={check.label}>
                <Link href={check.href} className="hfc-suggestion">
                  {check.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="hfc-section">
          <div className="hfc-help-banner">
            <div>
              <h2>Still stuck?</h2>
              <p>
                Hand it off to the support team. Your steps and notes go with
                it.
              </p>
            </div>
            <div className="hfc-actions">
              <Link href="/tickets" className="hfc-pill-btn">
                My tickets
              </Link>
              <Link
                href={
                  canSubmit
                    ? assistantHref(problem, "human")
                    : "/assistant?intent=human"
                }
                className="hfc-pill-btn hfc-solid"
              >
                Talk to a person
              </Link>
            </div>
          </div>
        </section>

        <footer className="hfc-footer">
          <nav aria-label="Footer" className="hfc-links">
            <Link href="/browse">Browse solutions</Link>
            <Link href="/tools">Toolkit</Link>
            <Link href="/status">System status</Link>
            <Link href="/tickets">My tickets</Link>
          </nav>
          <p>HelpDesk First · Level-1 IT self-service</p>
        </footer>
      </div>
    </div>
  );
}
