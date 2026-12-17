const path = require('node:path');

const fromHere = (relativePath) => path.join(__dirname, relativePath).replace(/\\/g, '/');

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [fromHere('index.html'), fromHere('src/**/*.{ts,tsx}')],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fff1f2',
          100: '#ffe4e6',
          200: '#fecdd3',
          300: '#fda4af',
          400: '#fb7185',
          500: '#f43f5e',
          600: '#e60023',
          700: '#c50f24',
          800: '#a30d1f',
          900: '#881337',
          950: '#4c0519',
        },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 1px 2px rgba(24, 24, 27, 0.04), 0 12px 32px -22px rgba(24, 24, 27, 0.28)',
        lift: '0 2px 4px rgba(24, 24, 27, 0.05), 0 22px 48px -22px rgba(24, 24, 27, 0.35)',
        glow: '0 12px 30px -12px rgba(230, 0, 35, 0.55)',
        panel: '0 1px 0 rgba(255, 255, 255, 0.7) inset, 0 14px 40px -26px rgba(24, 24, 27, 0.35)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.45s cubic-bezier(0.22, 1, 0.36, 1) both',
      },
    },
  },
  plugins: [],
};
