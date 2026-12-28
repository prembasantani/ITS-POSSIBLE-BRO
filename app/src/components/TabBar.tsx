import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {countQueued} from '../storage/db';
import {useDbValue} from '../storage/events';
import {getSyncJob} from '../storage/settings';
import {colors} from '../theme';

const ICONS: Record<string, string> = {
  Learn: '📚',
  Plan: '🎯',
  Problems: '🧩',
  Progress: '📈',
  Settings: '⚙️',
};

/**
 * Floating tab bar: a pill slides under the active tab (native-driver spring), the active icon
 * lifts, and badges show work in progress (AI sync running, chat questions waiting to send).
 */
export function TabBar({state, descriptors, navigation}: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const slot = width / state.routes.length;
  const x = useRef(new Animated.Value(0)).current;
  const queued = useDbValue(countQueued, []);
  const syncing = useDbValue(() => getSyncJob().status === 'running', []);

  useEffect(() => {
    Animated.spring(x, {
      toValue: state.index * slot,
      useNativeDriver: true,
      speed: 18,
      bounciness: 6,
    }).start();
  }, [state.index, slot, x]);

  return (
    <View style={[styles.wrap, {paddingBottom: Math.max(insets.bottom, 8)}]}>
      <View
        style={styles.bar}
        onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 && (
          <Animated.View
            style={[styles.pill, {width: slot, transform: [{translateX: x}]}]}
          />
        )}
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const {options} = descriptors[route.key];
          const label =
            typeof options.tabBarLabel === 'string'
              ? options.tabBarLabel
              : route.name;
          const badge =
            route.name === 'Progress' && queued > 0
              ? String(queued)
              : route.name === 'Plan' && syncing
              ? '•'
              : null;
          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) {
              navigation.navigate(route.name, route.params);
            }
          };
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={() =>
                navigation.emit({type: 'tabLongPress', target: route.key})
              }
              accessibilityRole="tab"
              accessibilityState={{selected: focused}}
              accessibilityLabel={
                badge && route.name === 'Progress'
                  ? `${label}, ${queued} questions waiting to send`
                  : label
              }
              style={styles.item}>
              <View>
                <Text style={[styles.icon, focused && styles.iconActive]}>
                  {ICONS[route.name] ?? '•'}
                </Text>
                {badge && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{badge}</Text>
                  </View>
                )}
              </View>
              <Text
                style={[styles.label, focused && styles.labelActive]}
                numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {backgroundColor: colors.bg, paddingHorizontal: 12, paddingTop: 6},
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  pill: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    left: 0,
    borderRadius: 16,
    backgroundColor: 'rgba(91,156,255,0.16)',
  },
  item: {
    flex: 1,
    minHeight: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  icon: {fontSize: 20, opacity: 0.55},
  iconActive: {opacity: 1, transform: [{translateY: -1}, {scale: 1.12}]},
  label: {fontSize: 11, color: colors.muted, fontWeight: '500'},
  labelActive: {color: colors.accent, fontWeight: '700'},
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    backgroundColor: colors.warn,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {color: '#000', fontSize: 10, fontWeight: '700'},
});
