import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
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
      accessibilityRole="button"
      accessibilityState={{disabled: Boolean(disabled)}}
      style={({pressed}) => [
        styles.button,
        kind === 'secondary' && styles.secondary,
        (pressed || disabled) && {opacity: 0.6},
        style,
      ]}>
      <Text
        style={[
          styles.buttonText,
          kind === 'secondary' && styles.secondaryText,
        ]}>
        {title}
      </Text>
    </Pressable>
  );
}

export function Chip({
  label,
  active,
  onPress,
  color,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  color?: string;
}) {
  return (
    // The Pressable is the full 48dp touch area; the visible pill inside it is smaller.
    // (hitSlop would be clipped by the horizontal ScrollViews chips sit in.)
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{selected: Boolean(active)}}
      style={styles.chipTouch}>
      <View
        style={[
          styles.chip,
          active && {
            backgroundColor: colors.accent,
            borderColor: colors.accent,
          },
          color ? {borderColor: color} : null,
        ]}>
        <Text
          style={[
            styles.chipText,
            active && styles.chipTextActive,
            color ? {color} : null,
          ]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

export function ProgressBar({value}: {value: number}) {
  return (
    <View style={styles.barTrack}>
      <View
        style={[
          styles.barFill,
          {width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`},
        ]}
      />
    </View>
  );
}

const lessonDot: Record<LessonStatus, string> = {
  not_started: colors.border,
  in_progress: colors.warn,
  done: colors.good,
};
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
export const nextProblemStatus = (s: ProblemStatus) =>
  order[(order.indexOf(s) + 1) % order.length];

// Extends small controls to a 48dp touch area without making them look bigger.
const slop = (height: number) => {
  const v = Math.max(0, Math.ceil((48 - height) / 2));
  return {top: v, bottom: v, left: 8, right: 8};
};

/** Status pill for a DSA problem. Tapping cycles todo -> attempted -> solved -> revisit. */
export function ProblemStatusButton({
  status,
  title,
  onPress,
}: {
  status: ProblemStatus;
  title: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={slop(28)}
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${problemStatusLabel[status]}. Tap to change status.`}
      style={[styles.status, {borderColor: problemStatusColor[status]}]}>
      <Text style={[styles.smallText, {color: problemStatusColor[status]}]}>
        {problemStatusLabel[status]}
      </Text>
    </Pressable>
  );
}

/** Small text button (e.g. "Explain approach") with a full-size touch area. */
export function TextLink({
  label,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.textLink}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}>
      <Text style={[styles.smallText, styles.link]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  secondary: {
    backgroundColor: colors.cardAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  buttonText: {color: '#fff', fontWeight: '600', fontSize: 15},
  secondaryText: {color: colors.text},
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  chipTouch: {minHeight: 48, justifyContent: 'center', marginRight: 8},
  chipText: {color: colors.muted, fontSize: 13, fontWeight: '500'},
  chipTextActive: {color: '#fff'},
  barTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.cardAlt,
    overflow: 'hidden',
  },
  barFill: {height: 6, backgroundColor: colors.good},
  dot: {width: 10, height: 10, borderRadius: 5},
  status: {
    borderWidth: 1,
    borderRadius: 14,
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  smallText: {fontSize: 13, fontWeight: '500'},
  link: {color: colors.accent},
  textLink: {minHeight: 48, justifyContent: 'center', paddingHorizontal: 4},
});
