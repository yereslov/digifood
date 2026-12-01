/** @type {import("tailwindcss").Config} */
module.exports = {
  theme: {
    extend: {
      colors: {
        background: "rgb(var(--app-background) / <alpha-value>)",
        surface: "rgb(var(--app-surface) / <alpha-value>)",
        raised: "rgb(var(--app-raised) / <alpha-value>)",
        track: "rgb(var(--app-track) / <alpha-value>)",
        divider: "rgb(var(--app-divider) / <alpha-value>)",
        text: "rgb(var(--app-text) / <alpha-value>)",
        muted: "rgb(var(--app-muted) / <alpha-value>)",
        focus: "rgb(var(--app-focus) / <alpha-value>)",
        error: "rgb(var(--app-error) / <alpha-value>)",
        protein: "#38BDF8",
        fat: "#FBBF24",
        carbs: "#34D399",
        water: "#38BDF8",
        deficit: "rgb(var(--app-deficit) / <alpha-value>)",
        surplus: "rgb(var(--app-surplus) / <alpha-value>)",
        "chart-in": "rgb(var(--app-chart-in) / <alpha-value>)",
        "chart-out": "rgb(var(--app-chart-out) / <alpha-value>)",
        active: "#A1FF4A",
        "accent-text": "rgb(var(--app-accent-text) / <alpha-value>)",
        ink: "#090C10",
      },
    },
  },
};
