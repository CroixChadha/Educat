/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        editorial: ["var(--lh-font-heading)", "Georgia", "serif"],
        sans: [
          "var(--lh-font-ui)",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif",
        ],
        mono: [
          "SF Mono",
          "JetBrains Mono",
          "Fira Code",
          "Menlo",
          "Monaco",
          "monospace",
        ],
      },
      colors: {
        canvas: "rgb(var(--lh-canvas) / <alpha-value>)",
        sidebar: "rgb(var(--lh-sidebar) / <alpha-value>)",
        card: "rgb(var(--lh-surface) / <alpha-value>)",
        elevated: "rgb(var(--lh-elevated) / <alpha-value>)",
        hairline: "rgb(var(--lh-border) / <alpha-value>)",
        ink: {
          DEFAULT: "rgb(var(--lh-ink) / <alpha-value>)",
          muted: "rgb(var(--lh-ink-muted) / <alpha-value>)",
          faint: "rgb(var(--lh-ink-faint) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--lh-accent) / <alpha-value>)",
          fg: "rgb(var(--lh-accent-fg) / <alpha-value>)",
        },
        surface: {
          950: "rgb(var(--lh-canvas) / <alpha-value>)",
          900: "rgb(var(--lh-sidebar) / <alpha-value>)",
          850: "rgb(var(--lh-surface) / <alpha-value>)",
          800: "rgb(var(--lh-elevated) / <alpha-value>)",
          750: "rgb(var(--lh-elevated) / <alpha-value>)",
          700: "rgb(var(--lh-border) / <alpha-value>)",
        },
      },
    },
  },
  plugins: [],
};
