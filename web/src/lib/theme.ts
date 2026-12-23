/**
 * Theme state — single owner for light/dark.
 *
 * Previously the read/apply/persist logic was copy-pasted in app/page.tsx
 * and app/admin/page.tsx (and a third copy runs pre-hydration in
 * app/layout.tsx, which must stay inline to avoid a flash of wrong theme).
 * Behaviour is byte-for-byte the old logic: light is the default, only the
 * exact string "dark" in storage means dark.
 */
import { STORAGE_KEYS, storageGet, storageSet } from "@/lib/storage-keys";

export type Theme = "light" | "dark";

export const THEME_COLORS: Record<Theme, string> = {
  light: "#f4f7f2",
  dark: "#111613",
};

/** Theme already applied to <html> by the layout bootstrap script (SSR-safe). */
export function initialTheme(): Theme {
  return typeof document !== "undefined" &&
    document.documentElement.dataset.theme === "dark"
    ? "dark"
    : "light";
}

/** Theme persisted by the user; anything other than "dark" means light. */
export function readStoredTheme(): Theme {
  return storageGet(STORAGE_KEYS.theme) === "dark" ? "dark" : "light";
}

/**
 * Apply a theme to the document. `persist` writes it back to storage;
 * `updateMeta` also updates the theme-color meta tag (main app only —
 * the admin page historically did not).
 */
export function applyTheme(
  theme: Theme,
  opts: { persist?: boolean; updateMeta?: boolean } = {},
): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    if (opts.updateMeta) {
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", THEME_COLORS[theme]);
    }
  }
  if (opts.persist) storageSet(STORAGE_KEYS.theme, theme);
}
