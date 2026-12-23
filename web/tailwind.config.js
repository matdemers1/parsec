import { fileURLToPath } from "node:url";
import plugin from "tailwindcss/plugin";
const dir = fileURLToPath(new URL(".", import.meta.url));
const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;
/** @type {import('tailwindcss').Config} */
export default {
  content: [`${dir}index.html`, `${dir}src/**/*.{ts,tsx}`],
  theme: {
    extend: {
      colors: {
        // Design tokens (web/src/index.css, Figma "Parsec colour").
        surface: { canvas: v("surface-canvas"), raised: v("surface-raised"), sunken: v("surface-sunken"), control: v("surface-control"), selected: v("surface-selected"), viewer: v("surface-viewer") },
        edge: { DEFAULT: v("border-default"), strong: v("border-strong") },
        fg: { DEFAULT: v("text-primary"), secondary: v("text-secondary"), muted: v("text-muted"), "on-accent": v("text-on-accent") },
        accent: { teal: v("accent-teal"), ginger: v("accent-ginger") },
        status: { good: v("status-good"), warn: v("status-warn"), bad: v("status-bad") },
        callout: { "warn-bg": v("callout-warn-bg"), "warn-border": v("callout-warn-border"), "warn-text": v("callout-warn-text") },
      },
      fontFamily: {
        sans: ["'IBM Plex Sans'", "system-ui", "sans-serif"],
        mono: ["'IBM Plex Mono'", "ui-monospace", "monospace"],
      },
    },
  },
  // Fingers rather than a mouse: `coarse:min-h-[44px]`.
  plugins: [plugin(({ addVariant }) => addVariant("coarse", "@media (pointer: coarse)"))],
};
