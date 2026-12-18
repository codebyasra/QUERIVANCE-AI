export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.tsx'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        elev: 'var(--elev)',
        ink: 'var(--text)',
        muted: 'var(--muted)',
        brand: 'var(--primary)',
        accent: 'var(--accent)',
        onbrand: 'var(--on-primary)',
        line: 'var(--border)',
        mint: '#A5F3FC',
        teal: '#0F172A',
      },
      fontFamily: {
        sans: ['Manrope', 'system-ui', 'sans-serif'],
      },
    },
  },
}
