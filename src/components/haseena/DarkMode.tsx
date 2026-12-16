"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { isDark, setThemeMode, subscribeThemeMode, themeMode, type ThemeMode } from "@/lib/haseena/themeMode";
import { useMediaQuery } from "@/lib/useMediaQuery";

const useThemeMode = () => useSyncExternalStore(subscribeThemeMode, themeMode, () => "light" as ThemeMode);

/** Puts dark mode on the page while a signed-in screen is showing. The public
 * website, the sign-in screen and everything printed stay light. */
export function DarkModeSync({ active }: { active: boolean }) {
  const mode = useThemeMode();
  const deviceDark = useMediaQuery("(prefers-color-scheme: dark)");
  const dark = active && isDark(mode, deviceDark);
  useEffect(() => {
    const root = document.documentElement;
    if (dark) root.dataset.theme = "dark";
    else delete root.dataset.theme;
    return () => { delete root.dataset.theme; };
  }, [dark]);
  return null;
}

const CHOICES: { mode: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { mode: "light", label: "Light", Icon: Sun },
  { mode: "dark", label: "Dark", Icon: Moon },
  { mode: "system", label: "As device", Icon: Monitor },
];

/** The three choices, for the account panel. */
export function ThemeModePicker() {
  const mode = useThemeMode();
  return (
    <div role="radiogroup" aria-label="Screen colours" className="flex gap-1 rounded-full bg-neutral-100 p-1">
      {CHOICES.map(({ mode: m, label, Icon }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          onClick={() => setThemeMode(m)}
          className={`flex min-h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors ${mode === m ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500 hover:text-neutral-800"}`}
        >
          <Icon size={14} aria-hidden="true" /> {label}
        </button>
      ))}
    </div>
  );
}

/** One tap between light and dark, for the top bar. */
export function ThemeModeButton() {
  const mode = useThemeMode();
  const deviceDark = useMediaQuery("(prefers-color-scheme: dark)");
  const dark = isDark(mode, deviceDark);
  const label = dark ? "Light screen" : "Dark screen";
  const Icon = dark ? Sun : Moon;
  return (
    <button
      type="button"
      onClick={() => setThemeMode(dark ? "light" : "dark")}
      title={label}
      aria-label={label}
      className="hidden h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 sm:flex"
    >
      <Icon size={17} key={dark ? "sun" : "moon"} className="pop-in" aria-hidden="true" />
    </button>
  );
}
