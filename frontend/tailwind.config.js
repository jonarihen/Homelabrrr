/** @type {import('tailwindcss').Config} */

// The class names are Tailwind's own; what they look like is in aaris-tokens.css.
// Three greys for text, two for lines and four for surfaces: a number that is not
// one of them falls on the nearest. `gray` therefore means something else for
// text, lines and backgrounds, see the three maps below.
const v = (name) => `var(--${name})`;
const ramp = (steps) => Object.fromEntries(Object.entries(steps).flatMap(([keys, value]) => keys.split(' ').map((key) => [key, value])));
const names = (list, value) => Object.fromEntries(list.split(' ').map((name) => [name, value]));
// A tint over whatever is behind it, for the background of a state.
const tint = (name, percent) => `color-mix(in oklab, var(--${name}) ${percent}%, transparent)`;

const neutrals = 'gray slate zinc neutral stone';
const accents = 'orange blue indigo violet purple fuchsia sky cyan teal';
const surfaces = ramp({ '50 100 200': v('ink'), 300: v('ink-2'), '400 500': v('ink-3'), 600: v('line-strong'), 700: v('hover'), 800: v('raised'), 900: v('surface'), 950: v('bg') });
const lines = ramp({ '50 100 200': v('ink'), 300: v('ink-2'), '400 500': v('ink-3'), '600 700': v('line-strong'), '800 900 950': v('line') });
const inks = ramp({ '50 100 200': v('ink'), '300 400': v('ink-2'), '500 600 700 800': v('ink-3'), '900 950': v('bg') });

const state = (name, text = name) => ramp({ '50 100 200 300 400': v(text), '500 600': v(name), 700: tint(name, 70), 800: tint(name, 40), 900: tint(name, 22), 950: tint(name, 12) });
const accent = ramp({ '50 100 200 300 400': v('accent-text'), 500: v('accent-hover'), 600: v('accent'), 700: tint('accent', 70), 800: tint('accent', 40), 900: tint('accent', 22), 950: tint('accent', 12) });
const readable = (text) => ramp({ '50 100 200 300 400 500 600 700 800 900 950': v(text) });

const states = {
  ...names('green emerald lime', state('ok')),
  ...names('amber yellow', state('warning')),
  ...names('red rose', state('danger', 'danger-text')),
};
const lineColors = names(neutrals, lines);

export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        white: v('ink'), // never pure white
        black: v('bg'), // never pure black
        ...names(neutrals, surfaces),
        ...names(accents, accent),
        ...states,
      },
      textColor: {
        ...names(neutrals, inks),
        ...names(accents, readable('accent-text')),
        ...names('green emerald lime', readable('ok')),
        ...names('amber yellow', readable('warning')),
        ...names('red rose', readable('danger-text')),
      },
      placeholderColor: names(neutrals, inks),
      borderColor: lineColors,
      divideColor: lineColors,
      ringColor: lineColors,
      outlineColor: lineColors,
      fontFamily: { sans: [v('font-sans')], mono: [v('font-mono')] },
      // Square. Only what is really round, such as a spinner, says `rounded-full`.
      borderRadius: { ...names('none sm DEFAULT md lg xl 2xl 3xl', '0'), full: '9999px' },
      // Lines instead of shadows.
      boxShadow: names('none sm DEFAULT md lg xl 2xl inner', 'none'),
    },
  },
  plugins: [],
};
