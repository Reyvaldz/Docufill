/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      boxShadow: {
        card: '0 2px 5px rgba(35, 40, 65, 0.04), 0 12px 28px rgba(35, 40, 65, 0.06)',
      },
      colors: {
        brand: {
          50: '#f1f0fb',
          100: '#e8e6f9',
          200: '#d7d3f2',
          300: '#bcb6e8',
          500: '#6d65b4',
          600: '#5751a3',
          700: '#47418a',
          900: '#312d60',
        },
      },
    },
  },
  plugins: [],
}

