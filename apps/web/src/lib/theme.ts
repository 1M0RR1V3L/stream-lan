// index.html reads the same key before the first paint, so the page never flashes light.
const STORAGE_KEY = "stream-lan:theme";
const SYSTEM_DARK = "(prefers-color-scheme: dark)";

function storedTheme(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Private windows and blocked site data throw; the system theme still applies.
    return null;
  }
}

function applyTheme(dark: boolean) {
  const root = document.documentElement;

  root.classList.toggle("dark", dark);
  // Scrollbars and native inputs follow color-scheme, not the .dark class.
  root.style.colorScheme = dark ? "dark" : "light";
}

/** Flips light and dark and remembers the choice over the system theme. */
export function toggleTheme() {
  const dark = !document.documentElement.classList.contains("dark");

  applyTheme(dark);

  try {
    localStorage.setItem(STORAGE_KEY, dark ? "dark" : "light");
  } catch {
    // Not remembered, but this page still switches.
  }
}

/** Until the user picks a theme, keep following the system one as it changes. */
export function followSystemTheme() {
  matchMedia(SYSTEM_DARK).addEventListener("change", (event) => {
    if (storedTheme() === null) {
      applyTheme(event.matches);
    }
  });
}
