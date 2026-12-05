import { fileURLToPath } from "node:url";
const dir = fileURLToPath(new URL(".", import.meta.url));
const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;
/** @type {import('tailwindcss').Config} */
export default {
  content: [`${dir}index.html`, `${dir}src/**/*.{ts,tsx}`],
  theme: {
    extend: {
      colors: {
        // Design tokens (web/src/index.css, Figma "Parsec colour"). Use these in new code.
        surface: { canvas: v("surface-canvas"), raised: v("surface-raised"), sunken: v("surface-sunken"), control: v("surface-control") },
        edge: { DEFAULT: v("border-default"), strong: v("border-strong") },
        fg: { DEFAULT: v("text-primary"), secondary: v("text-secondary"), muted: v("text-muted"), "on-accent": v("text-on-accent") },
        accent: { teal: v("accent-teal"), ginger: v("accent-ginger") },
        status: { good: v("status-good"), warn: v("status-warn"), bad: v("status-bad") },
        callout: { "warn-bg": v("callout-warn-bg"), "warn-border": v("callout-warn-border"), "warn-text": v("callout-warn-text") },
        // Older names, aliased onto the tokens until each page moves over.
        bg: v("bg"), bg2: v("bg2"), card: v("card"), ink: v("ink"), ink2: v("ink2"), muted: v("muted"),
        line: v("line"), ginger: v("ginger"), teal: v("teal"), pink: v("pink"), good: v("good"), bad: v("bad"), warn: v("warn"),
      },
      fontFamily: {
        // Fraunces is retired; "display" stays as an alias so existing headings keep working.
        display: ["'IBM Plex Sans'", "system-ui", "sans-serif"],
        sans: ["'IBM Plex Sans'", "system-ui", "sans-serif"],
        mono: ["'IBM Plex Mono'", "ui-monospace", "monospace"],
      },
    },
  },
};
