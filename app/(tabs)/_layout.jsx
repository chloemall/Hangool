// app/(tabs)/_layout.jsx
import { Ionicons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../context/AuthContext';

const roleAccess = {
  admin: ['dashboard', 'products', 'orders', 'expenses', 'report', 'website', 'mpesa'],
  kilimani: ['dashboard', 'orders', 'website'],
  imenti: ['dashboard', 'orders', 'website'],
  warehouse: ['dashboard', 'products'],
};

export default function TabsLayout() {
  const { user, userRole, loading } = useAuth();
  const insets = useSafeAreaInsets();

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' }}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  if (!user) return <Redirect href="/" />;

  if (!userRole) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' }}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  const normalizedRole = String(userRole).trim().toLowerCase();
  const allowed = roleAccess[normalizedRole] || [];
  const has = (route) => allowed.includes(route);

  // Debug hint — remove in production
  if (__DEV__) {
    console.log('[TabsLayout] role =', JSON.stringify(userRole), '| normalized =', normalizedRole, '| allowed =', allowed);
  }

  const safeBottom = Math.max(insets.bottom, 8);
  const tabBarHeight = 60 + safeBottom;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#2563eb',
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: {
          backgroundColor: '#fff',
          borderTopColor: '#e2e8f0',
          borderTopWidth: 1,
          height: tabBarHeight,
          paddingTop: 6,
          paddingBottom: safeBottom,
        },
        tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="grid-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="products"
        options={{
          title: 'Products',
          href: has('products') ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="cube-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: 'Sales',
          href: has('orders') ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="cart-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="expenses"
        options={{
          title: 'Expenses',
          href: has('expenses') ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="receipt-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="report"
        options={{
          title: 'Report',
          href: has('report') ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="bar-chart-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="website"
        options={{
          title: 'Website',
          href: has('website') ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="globe-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="mpesa"
        options={{
          title: 'M-Pesa',
          href: has('mpesa') ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="phone-portrait-outline" size={size ?? 22} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}