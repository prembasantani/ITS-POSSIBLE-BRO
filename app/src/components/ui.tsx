import React from 'react';
import {Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import type {LessonStatus, ProblemStatus} from '../storage/db';
import {colors} from '../theme';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({pressed}) => [
        styles.button,
        kind === 'secondary' && styles.secondary,
        (pressed || disabled) && {opacity: 0.6},
        style,
      ]}>
      <Text style={[styles.buttonText, kind === 'secondary' && {color: colors.text}]}>{title}</Text>
    </Pressable>
  );
}

export function Chip({label, active, onPress, color}: {label: string; active?: boolean; onPress?: () => void; color?: string}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, active && {backgroundColor: colors.accent, borderColor: colors.accent}, color ? {borderColor: color} : null]}>
      <Text style={[styles.chipText, active && {color: '#fff'}, color ? {color} : null]}>{label}</Text>
    </Pressable>
  );
}

export function ProgressBar({value}: {value: number}) {
  return (
    <View style={styles.barTrack}>
      <View style={[styles.barFill, {width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`}]} />
    </View>
  );
}

const lessonDot: Record<LessonStatus, string> = {not_started: colors.border, in_progress: colors.warn, done: colors.good};
export const StatusDot = ({status}: {status: LessonStatus}) => (
  <View style={[styles.dot, {backgroundColor: lessonDot[status]}]} />
);

export const problemStatusLabel: Record<ProblemStatus, string> = {
  todo: 'To do',
  attempted: 'Attempted',
  solved: 'Solved',
  revisit: 'Revisit',
};
export const problemStatusColor: Record<ProblemStatus, string> = {
  todo: colors.muted,
  attempted: colors.warn,
  solved: colors.good,
  revisit: colors.bad,
};
const order: ProblemStatus[] = ['todo', 'attempted', 'solved', 'revisit'];
export const nextProblemStatus = (s: ProblemStatus) => order[(order.indexOf(s) + 1) % order.length];

const styles = StyleSheet.create({
  button: {backgroundColor: colors.accent, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center'},
  secondary: {backgroundColor: colors.cardAlt, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border},
  buttonText: {color: '#fff', fontWeight: '600', fontSize: 15},
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: {color: colors.muted, fontSize: 13, fontWeight: '500'},
  barTrack: {height: 6, borderRadius: 3, backgroundColor: colors.cardAlt, overflow: 'hidden'},
  barFill: {height: 6, backgroundColor: colors.good},
  dot: {width: 10, height: 10, borderRadius: 5},
});
