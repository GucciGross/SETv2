/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        set: {
          // Palette lives in CSS variables (src/index.css) so light mode is a
          // variable swap; triplets keep Tailwind's /opacity modifiers working.
          bg: 'rgb(var(--set-bg) / <alpha-value>)',
          panel: 'rgb(var(--set-panel) / <alpha-value>)',
          panel2: 'rgb(var(--set-panel2) / <alpha-value>)',
          border: 'rgb(var(--set-border) / <alpha-value>)',
          text: 'rgb(var(--set-text) / <alpha-value>)',
          dim: 'rgb(var(--set-dim) / <alpha-value>)',
          accent: 'rgb(var(--set-accent) / <alpha-value>)',
          'on-accent': 'rgb(var(--set-on-accent) / <alpha-value>)',
          accent2: 'rgb(var(--set-accent2) / <alpha-value>)',
          ok: 'rgb(var(--set-ok) / <alpha-value>)',
          warn: 'rgb(var(--set-warn) / <alpha-value>)',
          err: 'rgb(var(--set-err) / <alpha-value>)',
          live: 'rgb(var(--set-live) / <alpha-value>)',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgb(var(--set-shadow) / .06)',
        pop: '0 3px 6px -3px rgb(var(--set-shadow) / .14), 0 16px 40px -12px rgb(var(--set-shadow) / .28)',
        'glow-accent': '0 0 0 2px rgb(var(--set-accent) / .24)',
      },
      maxWidth: {
        shell: '72rem',
      },
    },
  },
  plugins: [],
};
