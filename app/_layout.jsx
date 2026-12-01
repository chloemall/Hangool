 // app/_layout.jsx
import { Stack } from 'expo-router';
import { StatusBar } from 'react-native';
import { AuthProvider } from '../context/AuthContext';

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar barStyle="dark-content" backgroundColor="#f8fafc" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        {/* ⭐ Attendance screen lives OUTSIDE the tabs group */}
        <Stack.Screen name="attendance" />
      </Stack>
    </AuthProvider>
  );
} 