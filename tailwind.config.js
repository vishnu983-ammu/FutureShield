/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./index.html",
    "./mobile/www/index.html",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
