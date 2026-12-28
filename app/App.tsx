import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import React, {useEffect} from 'react';
import {StatusBar, StyleSheet, Text} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {loadContent} from './src/content';
import type {RootStackParamList, TabParamList} from './src/navigation';
import {ChatScreen} from './src/screens/ChatScreen';
import {LessonScreen} from './src/screens/LessonScreen';
import {PlanScreen} from './src/screens/PlanScreen';
import {ProblemsScreen} from './src/screens/ProblemsScreen';
import {ProgressScreen} from './src/screens/ProgressScreen';
import {SettingsScreen} from './src/screens/SettingsScreen';
import {TrackScreen} from './src/screens/TrackScreen';
import {TracksScreen} from './src/screens/TracksScreen';
import {initDb} from './src/storage/db';
import {startSync} from './src/sync';
import {colors, navTheme} from './src/theme';

initDb();
loadContent();

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const tabIcon = (glyph: string) =>
  function TabIcon({color}: {color: string}) {
    return <Text style={[styles.tabIcon, {color}]}>{glyph}</Text>;
  };

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
      }}>
      <Tab.Screen
        name="Learn"
        component={TracksScreen}
        options={{
          title: "It's Possible",
          tabBarLabel: 'Learn',
          tabBarIcon: tabIcon('📚'),
        }}
      />
      <Tab.Screen
        name="Plan"
        component={PlanScreen}
        options={{
          title: 'Study plan',
          tabBarLabel: 'Plan',
          tabBarIcon: tabIcon('🎯'),
        }}
      />
      <Tab.Screen
        name="Problems"
        component={ProblemsScreen}
        options={{tabBarIcon: tabIcon('🧩')}}
      />
      <Tab.Screen
        name="Progress"
        component={ProgressScreen}
        options={{tabBarIcon: tabIcon('📈')}}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{tabBarIcon: tabIcon('⚙️')}}
      />
    </Tab.Navigator>
  );
}

export default function App() {
  useEffect(() => startSync(), []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor={colors.card} />
      <NavigationContainer theme={navTheme}>
        <Stack.Navigator>
          <Stack.Screen
            name="Tabs"
            component={Tabs}
            options={{headerShown: false}}
          />
          <Stack.Screen name="Track" component={TrackScreen} />
          <Stack.Screen name="Lesson" component={LessonScreen} />
          <Stack.Screen name="Chat" component={ChatScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({tabIcon: {fontSize: 18}});
