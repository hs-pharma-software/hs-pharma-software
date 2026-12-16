/** Light, dark, or the device's own choice. Remembered on this device. */
export type ThemeMode = "light" | "dark" | "system";

const KEY = "mavin-theme-mode";
const listeners = new Set<() => void>();

export function themeMode(): ThemeMode {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "dark" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

export function setThemeMode(mode: ThemeMode): void {
  try { window.localStorage.setItem(KEY, mode); } catch { /* storage off: this visit only */ }
  listeners.forEach((l) => l());
}

export function subscribeThemeMode(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export const isDark = (mode: ThemeMode, deviceDark: boolean): boolean => mode === "dark" || (mode === "system" && deviceDark);
