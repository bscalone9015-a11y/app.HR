/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'media',
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      colors: {
        brand: { 50: '#eef5ff', 100: '#d9e8ff', 500: '#257de0', 600: '#1d66bb', 700: '#174f91' },
      },
    },
  },
  plugins: [],
};
