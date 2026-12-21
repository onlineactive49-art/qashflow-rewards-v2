import type { Config } from 'tailwindcss';

/**
 * QashFlow design tokens
 * ink      – deep oasis teal: primary surfaces, headings, primary actions
 * teal     – interactive teal: links, secondary actions, focus
 * saffron  – money in motion: pending earnings, highlights, the one warm accent
 * mint     – tinted wash + hairlines for informational surfaces
 * paper    – app background
 * coral    – reversals, errors, destructive actions
 * slate    – remapped to a green-grey neutral so every existing neutral matches the palette
 */
const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0A3A35', soft: '#124A43', deep: '#062925' },
        teal: { DEFAULT: '#0F6B5F', hover: '#0B574D' },
        saffron: { DEFAULT: '#FFB020', soft: '#FFE3A8', deep: '#B86E00' },
        mint: { DEFAULT: '#E4F3EC', line: '#BCDFCF', bright: '#19B37D' },
        paper: '#F3F6F4',
        coral: { DEFAULT: '#E5484D', soft: '#FDECEC' },
        // legacy aliases kept so older class names still resolve to the new palette
        navy: '#0A3A35',
        brand: '#0F6B5F',
        ice: '#E4F3EC',
        iceBorder: '#BCDFCF',
        slate: {
          50: '#F5F7F6',
          100: '#EBEFED',
          200: '#DCE3E0',
          300: '#BFCAC5',
          400: '#8E9C96',
          500: '#66756F',
          600: '#4D5B55',
          700: '#3A4742',
          800: '#27322E',
          900: '#18211E',
          950: '#0E1513',
        },
      },
      fontFamily: {
        sans: ['"Readex Pro Variable"', 'system-ui', 'sans-serif'],
        arabic: ['"Readex Pro Variable"', 'system-ui', 'sans-serif'],
        latin: ['"Readex Pro Variable"', 'system-ui', 'sans-serif'],
        // codes and amounts use the same family with tabular figures (see globals.css)
        mono: ['"Readex Pro Variable"', 'system-ui', 'sans-serif'],
      },
      keyframes: {
        'flow-in': {
          from: { transform: 'scaleX(0)' },
          to: { transform: 'scaleX(1)' },
        },
      },
      animation: {
        'flow-in': 'flow-in 900ms cubic-bezier(.2,.7,.2,1) both',
      },
    },
  },
  plugins: [],
};

export default config;
