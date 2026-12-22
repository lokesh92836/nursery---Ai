/** @type {import('tailwindcss').Config} */
const config = {
  content: [
    "./src/pages/**/*.{js,jsx,mdx}",
    "./src/components/**/*.{js,jsx,mdx}",
    "./src/features/**/*.{js,jsx,mdx}",
    "./src/app/**/*.{js,jsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"NB International Pro"',
          '"Noto Sans Telugu"',
          '"Noto Sans Devanagari"',
          "sans-serif",
        ],
      },
      colors: {
        primary: {
          DEFAULT: "#0A5030",
          hover: "#12633E",
          dark: "#063820",
          foreground: "#FFFFFF",
        },
        background: "#F7F9F7",
        surface: "#FFFFFF",
        sidebar: "#0A5030",
        accent: {
          DEFAULT: "#DCEEE3",
          foreground: "#063820",
        },
        foreground: "#17251D",
        muted: {
          DEFAULT: "#EEF3EF",
          foreground: "#64748B",
        },
        border: "#E2E8E3",
        danger: {
          DEFAULT: "#B42318",
          soft: "#FEF3F2",
        },
        warning: {
          DEFAULT: "#B45309",
          soft: "#FEF3C7",
        },
      },
      borderRadius: {
        lg: "12px",
        md: "10px",
        sm: "8px",
      },
      boxShadow: {
        card: "0 1px 2px 0 rgba(10, 80, 48, 0.04)",
      },
    },
  },
  plugins: [],
};

export default config;
