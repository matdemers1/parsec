import { fileURLToPath } from "node:url";
const dir = fileURLToPath(new URL(".", import.meta.url));
const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;
/** @type {import('tailwindcss').Config} */
export default {
  content: [`${dir}index.html`, `${dir}src/**/*.{ts,tsx}`],
  theme: {
    extend: {
      colors: {
        bg: v("bg"), bg2: v("bg2"), card: v("card"), ink: v("ink"), ink2: v("ink2"), muted: v("muted"),
        line: v("line"), ginger: v("ginger"), teal: v("teal"), pink: v("pink"), good: v("good"), bad: v("bad"), warn: v("warn"),
      },
      fontFamily: {
        display: ["Fraunces", "Georgia", "serif"],
        sans: ["Figtree", "system-ui", "sans-serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "monospace"],
      },
    },
  },
};
