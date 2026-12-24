/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      borderRadius: { md: "5px", lg: "7px", xl: "8px", "2xl": "10px" },
      fontSize: {
        "2xs": ["11.5px", "16px"],
        "1xs": ["12.5px", "17px"],
        xs: ["13.5px", "19px"],
      },
      fontFamily: {
        editorial: ["var(--lh-font-heading)", "Georgia", "serif"],
        sans: [
          "var(--lh-font-ui)",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif",
        ],
        mono: [
          "Reddit Mono Variable",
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
        // Selected or switched on
        pick: {
          DEFAULT: "rgb(var(--lh-pick) / <alpha-value>)",
          soft: "rgb(var(--lh-pick-soft) / <alpha-value>)",
        },
        // Logo colors, one meaning each (see LOGO_COLORS in useThemeStore.ts).
        // `-ink` is the readable version for text and icons, `-soft` the background behind it.
        ...Object.fromEntries(
          ["learn", "go", "alert", "check"].map((role) => [
            role,
            {
              DEFAULT: `rgb(var(--lh-${role}) / <alpha-value>)`,
              ink: `rgb(var(--lh-${role}-ink) / <alpha-value>)`,
              soft: `rgb(var(--lh-${role}-soft) / <alpha-value>)`,
            },
          ])
        ),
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
