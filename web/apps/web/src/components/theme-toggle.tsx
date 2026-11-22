import { Button } from "@stream-lan/ui/components/button";
import { Moon, Sun } from "lucide-react";

import { toggleTheme } from "@/lib/theme";

// The icon follows the .dark class through CSS, so the button needs no React state.
const ThemeToggle = () => (
  <Button
    variant="ghost"
    size="icon-sm"
    aria-label="Toggle light and dark theme"
    title="Toggle light and dark theme"
    onClick={toggleTheme}
  >
    <Sun className="hidden dark:block" />
    <Moon className="dark:hidden" />
  </Button>
);

export default ThemeToggle;
