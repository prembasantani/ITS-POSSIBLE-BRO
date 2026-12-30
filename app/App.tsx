import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import React, {useEffect} from 'react';
import {StatusBar, StyleSheet} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {loadContent} from './src/content';
import type {RootStackParamList, TabParamList} from './src/navigation';
import {TabBar} from './src/components/TabBar';
import {ChatScreen} from './src/screens/ChatScreen';
import {LessonScreen} from './src/screens/LessonScreen';
import {ModuleScreen} from './src/screens/ModuleScreen';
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

const renderTabBar = (props: BottomTabBarProps) => <TabBar {...props} />;

function Tabs() {
  return (
    <Tab.Navigator
      tabBar={renderTabBar}
      screenOptions={{
        headerStyle: styles.header,
        headerTitleStyle: styles.headerTitle,
        headerShadowVisible: false,
      }}>
      <Tab.Screen
        name="Learn"
        component={TracksScreen}
        options={{
          title: "It's Possible",
          tabBarLabel: 'Learn',
        }}
      />
      <Tab.Screen
        name="Plan"
        component={PlanScreen}
        options={{
          title: 'Study plan',
          tabBarLabel: 'Plan',
        }}
      />
      <Tab.Screen name="Problems" component={ProblemsScreen} />
      <Tab.Screen name="Progress" component={ProgressScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

export default function App() {
  useEffect(() => startSync(), []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor={colors.card} />
      <NavigationContainer theme={navTheme}>
        <Stack.Navigator
          screenOptions={{
            headerStyle: styles.header,
            headerTitleStyle: styles.headerTitle,
            headerShadowVisible: false,
            animation: 'slide_from_right',
          }}>
          <Stack.Screen
            name="Tabs"
            component={Tabs}
            options={{headerShown: false}}
          />
          <Stack.Screen name="Track" component={TrackScreen} />
          <Stack.Screen name="Module" component={ModuleScreen} />
          <Stack.Screen name="Lesson" component={LessonScreen} />
          <Stack.Screen name="Chat" component={ChatScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  header: {backgroundColor: colors.bg},
  headerTitle: {color: colors.text, fontWeight: '700'},
});
