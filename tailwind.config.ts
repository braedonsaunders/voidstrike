import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/editor/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        void: {
          50: '#f3f1ff',
          100: '#ebe5ff',
          200: '#d9ceff',
          300: '#bea6ff',
          400: '#9f75ff',
          500: '#843dff',
          600: '#7916ff',
          700: '#5514b8',
          800: '#34137a',
          900: '#1d0b45',
          950: '#100527',
        },
        /** Panels of the map editor. */
        editor: '#0a0015',
        plasma: {
          300: '#67e8f9',
          400: '#22d3ee',
          500: '#06b6d4',
          600: '#0891b2',
          700: '#0e7490',
          800: '#155e75',
          900: '#164e63',
        },
        dominion: {
          primary: '#4A90D9',
          secondary: '#2E5A8B',
          accent: '#7CB9E8',
        },
        synthesis: {
          primary: '#9B59B6',
          secondary: '#6C3483',
          accent: '#D7BDE2',
        },
        swarm: {
          primary: '#8B4513',
          secondary: '#5D2E0C',
          accent: '#DEB887',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['Orbitron', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
