import {DarkTheme, type Theme} from '@react-navigation/native';
import {StyleSheet} from 'react-native';

export const colors = {
  bg: '#0f1115',
  card: '#181b22',
  cardAlt: '#20242d',
  border: '#2a2f3a',
  text: '#e8eaf0',
  muted: '#9aa1ad',
  accent: '#5b9cff',
  good: '#3fb950',
  warn: '#d29922',
  bad: '#f85149',
  code: '#11141a',
};

/** One accent per track, used for card strips, icons and progress fills. */
export const trackStyle: Record<string, {color: string; icon: string}> = {
  career: {color: '#f2a65a', icon: '🧭'},
  dsa: {color: '#5b9cff', icon: '🧩'},
  'system-design': {color: '#a371f7', icon: '🏗️'},
  backend: {color: '#3fb9a4', icon: '🛠️'},
};
export const trackColor = (id: string) =>
  trackStyle[id]?.color ?? colors.accent;
export const trackIcon = (id: string) => trackStyle[id]?.icon ?? '📘';

export const navTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.card,
    text: colors.text,
    border: colors.border,
  },
};

export const difficultyColor = {
  Easy: colors.good,
  Medium: colors.warn,
  Hard: colors.bad,
} as const;

export const common = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.bg},
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 14,
  },
  h1: {color: colors.text, fontSize: 22, fontWeight: '700'},
  h2: {color: colors.text, fontSize: 17, fontWeight: '600'},
  body: {color: colors.text, fontSize: 15, lineHeight: 22},
  muted: {color: colors.muted, fontSize: 13},
});

const mono = 'monospace';

/** Styles for react-native-markdown-display. */
export const markdownStyles = StyleSheet.create({
  body: {color: colors.text, fontSize: 16, lineHeight: 24},
  heading1: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
    marginTop: 16,
    marginBottom: 8,
  },
  heading2: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '700',
    marginTop: 20,
    marginBottom: 8,
  },
  heading3: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '600',
    marginTop: 14,
    marginBottom: 6,
  },
  strong: {fontWeight: '700'},
  link: {color: colors.accent},
  blockquote: {
    backgroundColor: colors.cardAlt,
    borderLeftColor: colors.accent,
    borderLeftWidth: 3,
    paddingHorizontal: 10,
  },
  code_inline: {
    backgroundColor: colors.cardAlt,
    color: '#ffa657',
    fontFamily: mono,
    fontSize: 14,
    borderRadius: 4,
  },
  fence: {
    backgroundColor: colors.code,
    color: '#d2d7e0',
    fontFamily: mono,
    fontSize: 13,
    lineHeight: 19,
    padding: 12,
  },
  code_block: {
    backgroundColor: colors.code,
    color: '#d2d7e0',
    fontFamily: mono,
    fontSize: 13,
    padding: 12,
  },
  table: {borderColor: colors.border},
  th: {padding: 6, borderColor: colors.border},
  td: {padding: 6, borderColor: colors.border},
  tr: {borderColor: colors.border},
  hr: {backgroundColor: colors.border},
  bullet_list_icon: {color: colors.muted},
  ordered_list_icon: {color: colors.muted},
});
