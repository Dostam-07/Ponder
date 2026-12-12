import type { Config } from "tailwindcss";

/**
 * Design tokens are CSS variables defined in index.css (:root = dark, html.light = light).
 * Colors keep their historical token names (ink/fog/spark) so existing classes theme
 * automatically; RGB-triple format keeps Tailwind's alpha modifiers (/70, /20) working.
 *
 * NEW: Warm Graphite ramp (ink) + Amber accent
 * - ink-950 through ink-100 map to the warm graphite neutral ramp
 * - amber-500/400/300/600 map to the single accent color
 * - success/warning/danger/info remain semantic
 */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "rgb(var(--c-ink-950) / <alpha-value>)",
          900: "rgb(var(--c-ink-900) / <alpha-value>)",
          850: "rgb(var(--c-ink-850) / <alpha-value>)",
          800: "rgb(var(--c-ink-800) / <alpha-value>)",
          750: "rgb(var(--c-ink-750) / <alpha-value>)",
          700: "rgb(var(--c-ink-700) / <alpha-value>)",
          600: "rgb(var(--c-ink-600) / <alpha-value>)",
          500: "rgb(var(--c-ink-500) / <alpha-value>)",
          400: "rgb(var(--c-ink-400) / <alpha-value>)",
          300: "rgb(var(--c-ink-300) / <alpha-value>)",
          200: "rgb(var(--c-ink-200) / <alpha-value>)",
          100: "rgb(var(--c-ink-100) / <alpha-value>)",
        },
        amber: {
          600: "rgb(var(--c-amber-600) / <alpha-value>)",
          500: "rgb(var(--c-amber-500) / <alpha-value>)",
          400: "rgb(var(--c-amber-400) / <alpha-value>)",
          300: "rgb(var(--c-amber-300) / <alpha-value>)",
        },
        // Legacy fog/spark mappings (deprecated but kept for compatibility)
        // They now point to ink/amber values so old classes don't break
        fog: {
          500: "rgb(var(--c-ink-500) / <alpha-value>)",
          400: "rgb(var(--c-ink-400) / <alpha-value>)",
          300: "rgb(var(--c-ink-300) / <alpha-value>)",
          200: "rgb(var(--c-ink-200) / <alpha-value>)",
          100: "rgb(var(--c-ink-100) / <alpha-value>)",
        },
        spark: {
          600: "rgb(var(--c-amber-600) / <alpha-value>)",
          500: "rgb(var(--c-amber-500) / <alpha-value>)",
          400: "rgb(var(--c-amber-400) / <alpha-value>)",
          300: "rgb(var(--c-amber-300) / <alpha-value>)",
        },
        flame: {
          500: "rgb(var(--c-flame-500) / <alpha-value>)",
        },
        star: {
          500: "rgb(var(--c-star-500) / <alpha-value>)",
        },
        // Semantic status colors: components name the meaning, never a palette shade.
        success: {
          300: "rgb(var(--c-success) / <alpha-value>)",
          400: "rgb(var(--c-success) / <alpha-value>)",
          500: "rgb(var(--c-success) / <alpha-value>)",
        },
        warning: {
          300: "rgb(var(--c-warning) / <alpha-value>)",
          400: "rgb(var(--c-warning) / <alpha-value>)",
          500: "rgb(var(--c-warning) / <alpha-value>)",
        },
        danger: {
          300: "rgb(var(--c-danger) / <alpha-value>)",
          400: "rgb(var(--c-danger) / <alpha-value>)",
          500: "rgb(var(--c-danger) / <alpha-value>)",
        },
        info: {
          300: "rgb(var(--c-info) / <alpha-value>)",
          400: "rgb(var(--c-info) / <alpha-value>)",
          500: "rgb(var(--c-info) / <alpha-value>)",
        },
      },
      fontSize: {
        // Named steps replace arbitrary text-[Npx] values everywhere.
        micro: ["0.6875rem", { lineHeight: "1.45" }],
        caption: ["0.75rem", { lineHeight: "1.5" }],
        "body-sm": ["0.8125rem", { lineHeight: "1.55" }],
        body: ["0.875rem", { lineHeight: "1.6" }],
        reading: ["0.9375rem", { lineHeight: "1.7" }],
      },
      fontFamily: {
        sans: ["Geist", "Inter", "system-ui", "-apple-system", "sans-serif"],
      },
      keyframes: {
        "slide-in": {
          from: { transform: "translateX(16px)", opacity: "0" },
          to: { transform: "translateX(0)", opacity: "1" },
        },
        "fade-in-up": {
          from: { transform: "translateY(8px)", opacity: "0" },
          to: { transform: "translateY(0)", opacity: "1" },
        },
        "pulse-dot": {
          "0%, 100%": { opacity: "0.25" },
          "50%": { opacity: "1" },
        },
      },
      animation: {
        "slide-in": "slide-in 220ms cubic-bezier(0.22, 1, 0.36, 1)",
        "fade-in-up": "fade-in-up 300ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "pulse-dot": "pulse-dot 1.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;