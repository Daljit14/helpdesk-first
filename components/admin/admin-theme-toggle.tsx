"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/theme-provider";

/** Same round icon button as the theme switch on the help site. */
export function AdminThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const label = theme === "dark" ? "Use light theme" : "Use dark theme";
  return (
    <button
      type="button"
      className="hfc-icon-btn"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
    >
      {theme === "dark" ? (
        <Sun aria-hidden size={20} className="hf-mi-theme-icon" />
      ) : (
        <Moon aria-hidden size={20} className="hf-mi-theme-icon" />
      )}
    </button>
  );
}
