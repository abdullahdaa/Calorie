// Same Tailwind theme as the CDN config inside index.html — used only by the tests to build a local CSS file:
//   npx tailwindcss@3 -c tests/tailwind.config.js -o /tmp/tw.css --content index.html
const v = (n) => `rgb(var(--${n}-rgb) / <alpha-value>)`;
module.exports = {
  content: ['./index.html'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'), s1: v('surface-1'), s2: v('surface-2'), s3: v('surface-3'),
        primary: v('primary'), accent: v('accent'), ink: v('text'), muted: v('text-muted'),
        protein: v('protein'), carbs: v('carbs'), fats: v('fats'),
        ok: v('success'), danger: v('danger'), warn: v('warn'), onp: v('on-primary'), line: v('line'), faint: v('text-faint')
      },
      borderRadius: { xl: '12px', '2xl': '14px', '3xl': '16px' },
      fontFamily: { sans: ['Tajawal', 'system-ui', 'sans-serif'], brand: ['El Messiri', 'Tajawal', 'serif'] }
    }
  }
};
