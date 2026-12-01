export const THEME_SKIN_KEY = "secretary_agent_theme_skin";
export const THEME_ACCENT_KEY = "secretary_agent_theme_accent";
export const THEME_MODE_KEY = "secretary_agent_theme_mode";

export type ThemeSkin = "midnight" | "graphite" | "aurora" | "warm";
export type ThemeAccent = "orange" | "sky" | "violet" | "emerald" | "rose" | "amber";
export type ThemeMode = "dark" | "light";

export function normalizeThemeSkin(value: string | null): ThemeSkin {
  return value === "graphite" || value === "aurora" || value === "warm" ? value : "midnight";
}

export function normalizeThemeAccent(value: string | null): ThemeAccent {
  return value === "sky" || value === "violet" || value === "emerald" || value === "rose" || value === "amber" ? value : "orange";
}

export function normalizeThemeMode(value: string | null): ThemeMode {
  return value === "light" ? "light" : "dark";
}

export function syncDocumentThemeMode(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const normalized = mode === "light" ? "light" : "dark";
  const root = document.documentElement;
  const body = document.body;
  root.dataset.theme = normalized;
  root.classList.toggle("app-mode-light", normalized === "light");
  root.classList.toggle("app-mode-dark", normalized !== "light");
  root.style.colorScheme = normalized;
  if (body) {
    body.dataset.theme = normalized;
    body.classList.toggle("app-mode-light", normalized === "light");
    body.classList.toggle("app-mode-dark", normalized !== "light");
  }
}

export function syncDocumentThemeIdentity(skin: ThemeSkin, accent: ThemeAccent) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const body = document.body;
  root.dataset.skin = skin;
  root.dataset.accent = accent;
  if (body) {
    body.dataset.skin = skin;
    body.dataset.accent = accent;
  }
}
