"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallPrompt() {
  const pathname = usePathname();
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(
    null
  );
  const [dismissed, setDismissed] = useState(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem("hf-install-dismissed") === "1"
  );

  useEffect(() => {
    const handler = (event: Event) => {
      if (window.localStorage.getItem("hf-install-dismissed") === "1") {
        setDismissed(true);
        return;
      }
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (
    pathname?.startsWith("/admin") ||
    pathname?.startsWith("/assistant") ||
    !deferred ||
    dismissed
  )
    return null;

  return (
    <div className="glass glass--solid fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center gap-3 p-4">
      <Download className="h-5 w-5 shrink-0 text-primary" aria-hidden />
      <p className="flex-1 text-sm">
        Install HelpDesk First for quicker, offline-friendly access.
      </p>
      <Button
        size="sm"
        onClick={async () => {
          await deferred.prompt();
          setDeferred(null);
        }}
      >
        Install
      </Button>
      <button
        type="button"
        onClick={() => {
          window.localStorage.setItem("hf-install-dismissed", "1");
          setDismissed(true);
        }}
        className="min-h-10 shrink-0 px-1 text-sm text-muted-foreground hover:text-foreground"
      >
        Not now
      </button>
    </div>
  );
}
