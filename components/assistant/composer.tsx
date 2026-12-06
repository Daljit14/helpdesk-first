"use client";

import { ArrowUp, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Composer({
  value,
  onChange,
  onSend,
  disabled = false,
  sendDisabled = false,
  placeholder = "Describe your IT problem…",
  hint = null,
  hintTone = "muted",
  chat = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  disabled?: boolean;
  sendDisabled?: boolean;
  placeholder?: string;
  /** Live, non-blocking hint shown under the textarea while typing. */
  hint?: string | null;
  hintTone?: "muted" | "warning" | "danger";
  /** Chat-style redesign: round icon send button. */
  chat?: boolean;
}) {
  return (
    <div>
      <div data-composer className="flex items-end gap-2">
        <label htmlFor="assistant-input" className="sr-only">
          Describe your IT problem
        </label>
        <textarea
          id="assistant-input"
          aria-label="Describe your IT problem"
          aria-describedby="assistant-input-hint"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (!disabled && !sendDisabled) onSend();
            }
          }}
          rows={2}
          placeholder={placeholder}
          className={cn(
            "min-h-11 flex-1 resize-none rounded-lg border border-input bg-card p-3 outline-none transition-[border-color,box-shadow] focus:border-primary",
            hint && hintTone === "warning" && "hf-asst-input-warn",
            hint && hintTone === "danger" && "hf-asst-input-danger"
          )}
        />
        <Button
          type="button"
          size="lg"
          onClick={onSend}
          disabled={disabled || sendDisabled}
          data-send
          aria-label={chat ? "Send" : undefined}
        >
          {chat ? <ArrowUp aria-hidden /> : "Send"}
        </Button>
      </div>
      <p
        id="assistant-input-hint"
        aria-live="polite"
        className={cn(
          "hf-asst-hint min-h-5 pt-1.5 text-xs",
          hintTone === "warning" && "hf-asst-hint-warn",
          hintTone === "danger" && "hf-asst-hint-danger",
          hintTone === "muted" && "text-muted-foreground"
        )}
      >
        {hint && (
          <span
            key={hint}
            className="hf-asst-hint-in inline-flex items-center gap-1.5"
          >
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {hint}
          </span>
        )}
      </p>
    </div>
  );
}
