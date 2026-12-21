import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        navy: '#0F2854',
        brand: '#1C4D8D',
        ice: '#EBF7FC',
        iceBorder: '#BDE8F5',
      },
      fontFamily: {
        arabic: ['Cairo', 'sans-serif'],
        latin: ['Plus Jakarta Sans', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
