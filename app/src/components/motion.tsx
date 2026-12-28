import React, {useEffect, useRef, useState} from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {colors} from '../theme';

/**
 * A Pressable that shrinks slightly while pressed and shows the Android ripple.
 * Uses the native driver, so the animation never waits on the JS thread.
 */
export function PressableScale({
  style,
  children,
  rippleColor = 'rgba(255,255,255,0.08)',
  ...props
}: PressableProps & {
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  rippleColor?: string;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (v: number) =>
    Animated.spring(scale, {
      toValue: v,
      useNativeDriver: true,
      speed: 40,
      bounciness: 4,
    }).start();
  return (
    <Animated.View style={[styles.clip, style, {transform: [{scale}]}]}>
      <Pressable
        {...props}
        android_ripple={{color: rippleColor}}
        onPressIn={e => {
          to(0.97);
          props.onPressIn?.(e);
        }}
        onPressOut={e => {
          to(1);
          props.onPressOut?.(e);
        }}
        style={styles.fill}>
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** Progress bar whose fill slides to its value (native-driver translate, no re-layout). */
export function AnimatedBar({
  value,
  color = colors.good,
  height = 6,
}: {
  value: number;
  color?: string;
  height?: number;
}) {
  const [width, setWidth] = useState(0);
  const v = useRef(new Animated.Value(0)).current;
  const clamped = Math.min(1, Math.max(0, value));
  useEffect(() => {
    Animated.timing(v, {
      toValue: clamped,
      duration: 600,
      useNativeDriver: true,
    }).start();
  }, [clamped, v]);
  const translateX = v.interpolate({
    inputRange: [0, 1],
    outputRange: [-width, 0],
  });
  return (
    <View
      style={[styles.track, {height, borderRadius: height / 2}]}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      accessibilityRole="progressbar"
      accessibilityValue={{min: 0, max: 100, now: Math.round(clamped * 100)}}>
      <Animated.View
        style={[
          styles.barFill,
          {backgroundColor: color, transform: [{translateX}]},
        ]}
      />
    </View>
  );
}

/** Fades and slides children in once on mount; `delay` staggers lists. */
export function FadeIn({
  delay = 0,
  children,
  style,
}: {
  delay?: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, {
      toValue: 1,
      duration: 320,
      delay,
      useNativeDriver: true,
    }).start();
  }, [delay, v]);
  const translateY = v.interpolate({inputRange: [0, 1], outputRange: [12, 0]});
  return (
    <Animated.View style={[style, {opacity: v, transform: [{translateY}]}]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: {overflow: 'hidden'},
  fill: {flexGrow: 1},
  track: {backgroundColor: colors.cardAlt, overflow: 'hidden', width: '100%'},
  barFill: {...StyleSheet.absoluteFillObject},
});
