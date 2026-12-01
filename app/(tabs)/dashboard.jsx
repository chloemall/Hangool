 // screens/Dashboard.jsx
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import {
  collection,
  getDocs,
  limit,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LineChart, PieChart } from 'react-native-chart-kit';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../firebase';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CHART_WIDTH = SCREEN_WIDTH - 64;
const PIE_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];
const EXPENSE_COLORS = ['#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4'];

const KNOWN_ROLES = ['admin', 'kilimani', 'imenti', 'warehouse'];

// Hard cap so we never accidentally load a giant slice
const MAX_DOCS_PER_QUERY = 500;

const chartConfig = {
  backgroundGradientFrom: '#ffffff',
  backgroundGradientTo: '#ffffff',
  decimalPlaces: 0,
  color: (opacity = 1) => `rgba(99, 102, 241, ${opacity})`,
  labelColor: (opacity = 1) => `rgba(100, 116, 139, ${opacity})`,
  propsForDots: { r: '3', strokeWidth: '1.5' },
  propsForBackgroundLines: { stroke: '#e5e7eb', strokeDasharray: '3 3' },
};

const formatCurrency = (value) => {
  const num = Number(value);
  return `KSh ${Number.isFinite(num) ? num.toLocaleString() : 0}`;
};

const getDateKey = (date) => {
  try {
    return new Date(date).toISOString().split('T')[0];
  } catch {
    return new Date().toISOString().split('T')[0];
  }
};

// Build the 7-day window (oldest → newest) once
const buildLast7Days = () => {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    days.push(d);
  }
  return days;
};

const sevenDaysAgoTimestamp = () => {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  d.setHours(0, 0, 0, 0);
  return Timestamp.fromDate(d);
};

// ==================== SMALL COMPONENTS ====================
const Card = ({ children, style }) => (
  <View style={[styles.card, style]}>{children}</View>
);

const CardHeader = ({ title, icon }) => (
  <View style={styles.cardHeader}>
    <Text style={styles.cardTitle}>{title}</Text>
    <Feather name={icon} size={16} color="#94a3b8" />
  </View>
);

const LegendDot = ({ color, label }) => (
  <View style={styles.legendItem}>
    <View style={[styles.legendDot, { backgroundColor: color }]} />
    <Text style={styles.legendLabel}>{label}</Text>
  </View>
);

const EmptyChart = ({ icon, message }) => (
  <View style={styles.emptyChart}>
    <Feather name={icon} size={36} color="#cbd5e1" />
    <Text style={styles.emptyChartText}>{message}</Text>
  </View>
);

const StatCard = ({ title, value, icon, iconBg, iconColor }) => (
  <View style={styles.statCard}>
    <View style={[styles.statIcon, { backgroundColor: iconBg }]}>
      <Feather name={icon} size={18} color={iconColor} />
    </View>
    <Text style={styles.statLabel} numberOfLines={1}>
      {title}
    </Text>
    <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
      {value}
    </Text>
  </View>
);

// ==================== SAFE QUERY HELPERS ====================
// All queries below use only a single `where` on one field — no composite indexes.
// Sorting and secondary filtering happens client-side on ≤500 docs (instant).

// Fetch last-7-days sales. If shopName is provided, filter client-side.
const fetchRecentSales = async (shopName = null) => {
  const since = sevenDaysAgoTimestamp();
  const q = query(
    collection(db, 'sales'),
    where('createdAt', '>=', since),
    limit(MAX_DOCS_PER_QUERY)
  );
  const snap = await getDocs(q);
  let results = snap.docs.map((d) => {
    const data = d.data();
    const total =
      Number(data.total ?? data.totalPrice ?? data.amount ?? data.grandTotal ?? 0) || 0;
    return {
      id: d.id,
      ...data,
      createdAt: data.createdAt?.toDate?.() || new Date(),
      total,
      totalProfit: Number(data.totalProfit) || 0,
      shop: data.shop || 'Unassigned',
      source: 'store',
    };
  });
  // Client-side shop filter — avoids composite index
  if (shopName) {
    results = results.filter((s) => s.shop === shopName);
  }
  return results;
};

// Fetch last-7-days orders, filter confirmed + sort client-side.
const fetchRecentOrders = async () => {
  const since = sevenDaysAgoTimestamp();
  const q = query(
    collection(db, 'Orders'),
    where('createdAt', '>=', since),
    limit(MAX_DOCS_PER_QUERY)
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => {
      const data = d.data();
      if (!data.confirmed) return null;
      const orderDate = data.createdAt?.toDate?.() || new Date(data.createdAt);
      let totalProfit = Number(data.totalProfit) || 0;
      if (!totalProfit && data.items) {
        totalProfit = data.items.reduce((sum, item) => {
          const profit = Number(item.profit) || 0;
          return sum + profit * (Number(item.quantity) || 1);
        }, 0);
      }
      return {
        id: d.id,
        ...data,
        createdAt: orderDate,
        total: Number(data.totalPrice ?? data.total ?? 0) || 0,
        totalProfit,
        shop: 'Website',
        source: 'website',
        customerName: data.fullName || 'Website Customer',
        paymentMethod: 'M-Pesa',
      };
    })
    .filter((o) => o !== null);
};

// Fetch last-7-days expenses.
const fetchRecentExpenses = async () => {
  const since = sevenDaysAgoTimestamp();
  const q = query(
    collection(db, 'expenses'),
    where('expenseTimestamp', '>=', since),
    limit(MAX_DOCS_PER_QUERY)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      amount: Number(data.amount) || 0,
      expenseTimestamp: data.expenseTimestamp?.toDate?.() || new Date(),
    };
  });
};

// Fetch last-7-days warehouse transfers.
const fetchRecentTransfers = async () => {
  const since = sevenDaysAgoTimestamp();
  const q = query(
    collection(db, 'transfers'),
    where('timestamp', '>=', since),
    limit(MAX_DOCS_PER_QUERY)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...d.data(),
    timestamp: d.data().timestamp?.toDate?.() || new Date(),
  }));
};

// Products — inventory is bounded (hundreds, not millions).
// Cached in a module-level var so refreshes don't re-download.
let _productsCache = null;
const fetchProducts = async (force = false) => {
  if (_productsCache && !force) return _productsCache;
  const snap = await getDocs(collection(db, 'products'));
  _productsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return _productsCache;
};

// ==================== MAIN ====================
export default function Dashboard({ userRole: userRoleProp }) {
  const { userRole: userRoleFromAuth, loading: authLoading, logout } = useAuth();
  const rawRole = userRoleProp || userRoleFromAuth || '';
  const userRole = String(rawRole).trim().toLowerCase();
  const isValidRole = KNOWN_ROLES.includes(userRole);

  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const shopName = useMemo(() => {
    if (userRole === 'kilimani') return 'Kilimani Store';
    if (userRole === 'imenti') return 'Imenti Store';
    if (userRole === 'warehouse') return 'Warehouse';
    return null;
  }, [userRole]);

  const [stats, setStats] = useState({
    totalProducts: 0,
    lowStockProducts: 0,
    totalSales: 0,
    totalRevenue: 0,
    totalProductProfit: 0,
    totalExpenses: 0,
    turnoverTax: 0,
    netProfitAfterTax: 0,
    profitMargin: 0,
    averageOrderValue: 0,
  });
  const [recentSales, setRecentSales] = useState([]);
  const [dailyData, setDailyData] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [categoryData, setCategoryData] = useState([]);
  const [expenseCategories, setExpenseCategories] = useState([]);

  const fetchedForRoleRef = useRef(null);

  const fetchDashboardData = async (role, shop, forceProducts = false) => {
    try {
      setLoading(true);
      setLoadError(null);

      // Run independent queries in parallel
      const [products, transfers, sales, orders, expenses] = await Promise.all([
        fetchProducts(forceProducts),
        role === 'warehouse' ? fetchRecentTransfers() : Promise.resolve([]),
        role === 'admin' || role === 'kilimani' || role === 'imenti'
          ? fetchRecentSales(role === 'admin' ? null : shop)
          : Promise.resolve([]),
        role === 'admin' ? fetchRecentOrders() : Promise.resolve([]),
        role === 'admin' ? fetchRecentExpenses() : Promise.resolve([]),
      ]);

      // ---------- PRODUCTS ----------
      let stockField = 'quantity';
      if (role === 'kilimani') stockField = 'kilimaniStock';
      else if (role === 'imenti') stockField = 'imentiStock';
      else if (role === 'warehouse') stockField = 'quantity';

      const totalProducts = products.length;
      const lowStockProducts =
        role === 'admin'
          ? products.filter((p) => (p.quantity || 0) < 5).length
          : products.filter((p) => (p[stockField] || 0) < 5).length;

      // ---------- WAREHOUSE ----------
      if (role === 'warehouse') {
        const totalTransfers = transfers.length;
        const recentTransfers = [...transfers]
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 5);

        const last7Keys = buildLast7Days().map(getDateKey);
        const transfersByDate = {};
        transfers.forEach((t) => {
          const k = getDateKey(t.timestamp);
          if (last7Keys.includes(k))
            transfersByDate[k] = (transfersByDate[k] || 0) + (t.quantity || 0);
        });
        setDailyData(
          last7Keys.map((date) => ({
            date: date.slice(5),
            transfers: transfersByDate[date] || 0,
          }))
        );

        setStats({
          totalProducts,
          lowStockProducts,
          totalSales: totalTransfers,
          totalRevenue: 0,
          totalProductProfit: 0,
          totalExpenses: 0,
          turnoverTax: 0,
          netProfitAfterTax: 0,
          profitMargin: 0,
          averageOrderValue: 0,
        });
        setRecentSales(
          recentTransfers.map((t) => ({
            customerName: `${t.productTitle || 'Unknown'} → ${
              t.to === 'kilimani' ? 'Kilimani' : 'Imenti'
            }`,
            total: Number(t.quantity) || 0,
            createdAt: t.timestamp,
            paymentMethod: 'Transfer',
            source: 'warehouse',
            productNo: t.productNo || '',
          }))
        );
        setTopProducts([]);
        setCategoryData([]);
        setExpenseCategories([]);
        return;
      }

      // ---------- ADMIN / KILIMANI / IMENTI ----------
      const allTransactions = role === 'admin' ? [...sales, ...orders] : sales;

      const totalSales = allTransactions.length;
      const totalRevenue = allTransactions.reduce(
        (s, t) => s + (Number(t.total) || 0),
        0
      );
      const totalProductProfit = allTransactions.reduce(
        (s, t) => s + (Number(t.totalProfit) || 0),
        0
      );
      const totalExpenses =
        role === 'admin' ? expenses.reduce((s, e) => s + e.amount, 0) : 0;

      // Daily aggregation
      const last7Keys = buildLast7Days().map(getDateKey);

      const salesByDate = {};
      allTransactions.forEach((t) => {
        const k = getDateKey(t.createdAt);
        if (last7Keys.includes(k))
          salesByDate[k] = (salesByDate[k] || 0) + (Number(t.total) || 0);
      });

      const expensesByDate = {};
      if (role === 'admin') {
        expenses.forEach((exp) => {
          const k = getDateKey(exp.expenseTimestamp);
          if (last7Keys.includes(k))
            expensesByDate[k] = (expensesByDate[k] || 0) + (exp.amount || 0);
        });
      }

      setDailyData(
        last7Keys.map((date) => ({
          date: date.slice(5),
          sales: salesByDate[date] || 0,
          expenses: expensesByDate[date] || 0,
          profit: (salesByDate[date] || 0) - (expensesByDate[date] || 0),
        }))
      );

      setRecentSales(
        [...allTransactions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5)
      );

      // Top products
      const productSalesCount = {};
      allTransactions.forEach((t) => {
        (t.items || []).forEach((item) => {
          const id = item.id || item.productNo;
          if (id)
            productSalesCount[id] =
              (productSalesCount[id] || 0) + (Number(item.quantity) || 1);
        });
      });
      setTopProducts(
        Object.entries(productSalesCount)
          .map(([id, count]) => {
            const product = products.find((p) => p.id === id || p.productNo === id);
            return { title: product?.title || 'Unknown', count };
          })
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
      );

      // Category breakdown
      const categoryVolume = {};
      allTransactions.forEach((t) => {
        (t.items || []).forEach((item) => {
          const product = products.find(
            (p) => p.id === item.id || p.productNo === item.id
          );
          const cat = product?.category || 'Other';
          categoryVolume[cat] =
            (categoryVolume[cat] || 0) + (Number(item.quantity) || 1);
        });
      });
      setCategoryData(
        Object.entries(categoryVolume)
          .map(([name, value]) => ({ name, value }))
          .sort((a, b) => b.value - a.value)
          .slice(0, 5)
      );

      // Expense categories (admin only)
      if (role === 'admin') {
        const expCatMap = {};
        expenses.forEach((exp) => {
          const cat = exp.category || 'Miscellaneous';
          expCatMap[cat] = (expCatMap[cat] || 0) + (exp.amount || 0);
        });
        setExpenseCategories(
          Object.entries(expCatMap)
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 5)
        );
      } else {
        setExpenseCategories([]);
      }

      // Stats
      const turnoverTax = role === 'admin' ? totalRevenue * 0.015 : 0;
      const netProfitAfterTax =
        role === 'admin'
          ? totalProductProfit - totalExpenses - turnoverTax
          : 0;
      const profitMargin =
        role === 'admin' && totalRevenue > 0
          ? (netProfitAfterTax / totalRevenue) * 100
          : 0;

      setStats({
        totalProducts,
        lowStockProducts,
        totalSales,
        totalRevenue,
        totalProductProfit,
        totalExpenses,
        turnoverTax,
        netProfitAfterTax,
        profitMargin,
        averageOrderValue: totalSales > 0 ? totalRevenue / totalSales : 0,
      });
    } catch (error) {
      console.error('Dashboard fetch error:', error);
      setLoadError(error?.message || 'Failed to load dashboard data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Fire once per role
  useEffect(() => {
    if (!isValidRole) return;
    if (fetchedForRoleRef.current === userRole) return;
    fetchedForRoleRef.current = userRole;
    fetchDashboardData(userRole, shopName);
  }, [userRole, isValidRole, shopName]);

  const onRefresh = () => {
    if (!isValidRole) return;
    setRefreshing(true);
    fetchedForRoleRef.current = null;
    fetchDashboardData(userRole, shopName, true);
  };

  // ==================== LOGOUT ====================
  const handleLogout = () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to log out of the POS dashboard?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log Out',
          style: 'destructive',
          onPress: async () => {
            try {
              setLoggingOut(true);
              _productsCache = null;
              await logout();
              router.replace('/');
            } catch (error) {
              console.error('Logout error:', error);
              Alert.alert('Error', 'Failed to log out. Please try again.');
            } finally {
              setLoggingOut(false);
            }
          },
        },
      ]
    );
  };

  const handleAttendance = () => {
    router.push('/attendance');
  };

  const statCards = useMemo(() => {
    if (userRole === 'warehouse') {
      return [
        { title: 'Total Products', value: stats.totalProducts, icon: 'shopping-bag', iconBg: '#dbeafe', iconColor: '#2563eb' },
        { title: 'Low Stock', value: stats.lowStockProducts, icon: 'alert-circle', iconBg: '#fee2e2', iconColor: '#dc2626' },
        { title: 'Total Transfers (7d)', value: stats.totalSales, icon: 'repeat', iconBg: '#f3e8ff', iconColor: '#9333ea' },
      ];
    }

    const base = [
      { title: 'Total Products', value: stats.totalProducts, icon: 'shopping-bag', iconBg: '#dbeafe', iconColor: '#2563eb' },
      { title: 'Low Stock', value: stats.lowStockProducts, icon: 'alert-circle', iconBg: '#fee2e2', iconColor: '#dc2626' },
      { title: 'Sales (7d)', value: stats.totalSales, icon: 'shopping-cart', iconBg: '#d1fae5', iconColor: '#059669' },
      { title: 'Revenue (7d)', value: formatCurrency(stats.totalRevenue), icon: 'dollar-sign', iconBg: '#f3e8ff', iconColor: '#9333ea' },
      { title: 'Product Profit (7d)', value: formatCurrency(stats.totalProductProfit), icon: 'trending-up', iconBg: '#dcfce7', iconColor: '#16a34a' },
    ];

    if (userRole === 'admin') {
      return [
        ...base,
        { title: 'Expenses (7d)', value: formatCurrency(stats.totalExpenses), icon: 'credit-card', iconBg: '#ffedd5', iconColor: '#ea580c' },
        { title: 'Turnover Tax (1.5%)', value: formatCurrency(stats.turnoverTax), icon: 'pie-chart', iconBg: '#fef9c3', iconColor: '#ca8a04' },
        {
          title: 'Net Profit After Tax',
          value: formatCurrency(stats.netProfitAfterTax),
          icon: 'trending-up',
          iconBg: stats.netProfitAfterTax >= 0 ? '#dcfce7' : '#fee2e2',
          iconColor: stats.netProfitAfterTax >= 0 ? '#16a34a' : '#dc2626',
        },
      ];
    }
    return base;
  }, [userRole, stats]);

  const lineData = useMemo(() => {
    if (!dailyData || dailyData.length === 0) return null;
    const labels = dailyData.map((d) => d.date);
    if (userRole === 'warehouse') {
      return {
        labels,
        datasets: [
          { data: dailyData.map((d) => d.transfers || 0), color: () => '#8b5cf6', strokeWidth: 2 },
        ],
      };
    } else if (userRole === 'admin') {
      return {
        labels,
        datasets: [
          { data: dailyData.map((d) => d.sales || 0), color: () => '#10b981', strokeWidth: 2 },
          { data: dailyData.map((d) => d.expenses || 0), color: () => '#f59e0b', strokeWidth: 2 },
          { data: dailyData.map((d) => d.profit || 0), color: () => '#6366f1', strokeWidth: 2 },
        ],
      };
    }
    return {
      labels,
      datasets: [
        { data: dailyData.map((d) => d.sales || 0), color: () => '#10b981', strokeWidth: 2 },
      ],
    };
  }, [dailyData, userRole]);

  const lineHasData =
    lineData && lineData.datasets.some((ds) => ds.data.some((v) => v !== 0));

  const warehouseTop = useMemo(() => {
    if (userRole !== 'warehouse') return [];
    const counts = {};
    recentSales.forEach((t) => {
      const key = t.productNo || (t.customerName || '').split('→')[0].trim();
      counts[key] = (counts[key] || 0) + (Number(t.total) || 0);
    });
    return Object.entries(counts)
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [userRole, recentSales]);

  const topProductsToShow = userRole === 'warehouse' ? warehouseTop : topProducts;
  const maxTop = Math.max(1, ...topProductsToShow.map((p) => p.count || 0));

  const pieCategory = useMemo(
    () =>
      categoryData
        .filter((c) => c.value > 0)
        .map((c, i) => ({
          name: c.name.length > 10 ? c.name.slice(0, 9) + '…' : c.name,
          population: c.value,
          color: PIE_COLORS[i % PIE_COLORS.length],
          legendFontColor: '#64748b',
          legendFontSize: 11,
        })),
    [categoryData]
  );

  const pieExpenses = useMemo(
    () =>
      expenseCategories
        .filter((c) => c.value > 0)
        .map((c, i) => ({
          name: c.name.length > 10 ? c.name.slice(0, 9) + '…' : c.name,
          population: c.value,
          color: EXPENSE_COLORS[i % EXPENSE_COLORS.length],
          legendFontColor: '#64748b',
          legendFontSize: 11,
        })),
    [expenseCategories]
  );

  // ==================== LOADING GATES ====================
  if (authLoading && !isValidRole) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <LinearGradient
            colors={['#3b82f6', '#6366f1']}
            style={styles.loadingSpinner}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          >
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Preparing your dashboard…</Text>
          <Text style={styles.loadingSubtext}>Resolving your role</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!isValidRole) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <Feather name="alert-circle" size={48} color="#dc2626" />
          <Text style={[styles.loadingText, { marginTop: 12 }]}>Role not recognised</Text>
          <Text style={styles.loadingSubtext}>
            Contact admin — your account role is missing or invalid
          </Text>
          <TouchableOpacity onPress={handleLogout} style={[styles.bottomLogout, { marginTop: 20, paddingHorizontal: 24 }]}>
            <Feather name="log-out" size={16} color="#dc2626" />
            <Text style={styles.bottomLogoutText}>Log Out</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <LinearGradient
            colors={['#3b82f6', '#6366f1']}
            style={styles.loadingSpinner}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          >
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Loading dashboard…</Text>
          <Text style={styles.loadingSubtext}>Fetching last 7 days of data</Text>
        </View>
      </SafeAreaView>
    );
  }

  const displayName = userRole === 'admin' ? 'Admin' : shopName || 'User';
  const roleLabel =
    userRole === 'admin'
      ? 'Full Access'
      : userRole === 'warehouse'
      ? 'Warehouse'
      : userRole
      ? userRole.charAt(0).toUpperCase() + userRole.slice(1)
      : 'User';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#6366f1']} />
        }
      >
        {loadError && (
          <View style={styles.errorBanner}>
            <Feather name="alert-triangle" size={16} color="#b45309" />
            <Text style={styles.errorBannerText} numberOfLines={2}>
              {loadError}
            </Text>
            <TouchableOpacity onPress={onRefresh}>
              <Text style={styles.errorBannerRetry}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* HEADER */}
        <LinearGradient
          colors={['#3b82f6', '#6366f1']}
          style={styles.headerBanner}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          <View style={styles.headerRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <View style={styles.roleChip}>
                  <Feather name="user" size={10} color="#fff" />
                  <Text style={styles.roleChipText}>{roleLabel}</Text>
                </View>
              </View>
              <Text style={styles.headerTitle} numberOfLines={2}>
                Welcome back, {displayName}
              </Text>
              <Text style={styles.headerSub} numberOfLines={2}>
                {userRole === 'admin' &&
                  "Here's what's happening across all shops (last 7 days)."}
                {userRole === 'kilimani' && `Here's what's happening at ${shopName}.`}
                {userRole === 'imenti' && `Here's what's happening at ${shopName}.`}
                {userRole === 'warehouse' &&
                  'Here is your warehouse stock and transfer activity.'}
              </Text>
              <View style={styles.dateRow}>
                <Feather name="calendar" size={12} color="rgba(255,255,255,0.8)" />
                <Text style={styles.dateText} numberOfLines={1}>
                  {new Date().toLocaleDateString('en-US', {
                    weekday: 'long',
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                  })}
                </Text>
              </View>
            </View>

            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.headerActionBtn}
                onPress={handleAttendance}
                activeOpacity={0.75}
              >
                <Feather name="clock" size={18} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.headerActionBtn, { backgroundColor: 'rgba(239,68,68,0.25)' }]}
                onPress={handleLogout}
                activeOpacity={0.75}
                disabled={loggingOut}
              >
                {loggingOut ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Feather name="log-out" size={18} color="#fff" />
                )}
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={styles.attendanceBar}
            onPress={handleAttendance}
            activeOpacity={0.85}
          >
            <View style={styles.attendanceIcon}>
              <Feather name="check-square" size={16} color="#059669" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.attendanceTitle}>Attendance</Text>
              <Text style={styles.attendanceSub}>Mark & view staff attendance</Text>
            </View>
            <Feather name="chevron-right" size={18} color="#fff" />
          </TouchableOpacity>
        </LinearGradient>

        {/* STATS */}
        <View style={styles.statsGrid}>
          {statCards.map((card, i) => (
            <StatCard
              key={i}
              title={card.title}
              value={card.value}
              icon={card.icon}
              iconBg={card.iconBg}
              iconColor={card.iconColor}
            />
          ))}
        </View>

        {/* CHARTS */}
        <Card>
          <CardHeader
            title={
              userRole === 'warehouse'
                ? 'Daily Transfer Volume (7 days)'
                : 'Daily Performance (7 days)'
            }
            icon="bar-chart-2"
          />
          {lineHasData ? (
            <>
              <LineChart
                data={lineData}
                width={CHART_WIDTH}
                height={220}
                chartConfig={chartConfig}
                bezier
                withShadow={false}
                withInnerLines
                withOuterLines={false}
                fromZero
                style={styles.chart}
              />
              <View style={styles.legendRow}>
                {userRole === 'warehouse' ? (
                  <LegendDot color="#8b5cf6" label="Transfers" />
                ) : userRole === 'admin' ? (
                  <>
                    <LegendDot color="#10b981" label="Sales" />
                    <LegendDot color="#f59e0b" label="Expenses" />
                    <LegendDot color="#6366f1" label="Profit" />
                  </>
                ) : (
                  <LegendDot color="#10b981" label="Sales" />
                )}
              </View>
            </>
          ) : (
            <EmptyChart icon="bar-chart-2" message="No data for the last 7 days" />
          )}
        </Card>

        <Card>
          <CardHeader
            title={
              userRole === 'warehouse'
                ? 'Most Transferred Products'
                : 'Top Selling Products (7d)'
            }
            icon="package"
          />
          {topProductsToShow.length > 0 ? (
            <View style={{ marginTop: 6 }}>
              {topProductsToShow.map((p, i) => (
                <View key={i} style={styles.hbarRow}>
                  <Text style={styles.hbarLabel} numberOfLines={1}>
                    {p.title}
                  </Text>
                  <View style={styles.hbarTrack}>
                    <View
                      style={[
                        styles.hbarFill,
                        {
                          width: `${Math.max(4, (p.count / maxTop) * 100)}%`,
                          backgroundColor: userRole === 'warehouse' ? '#8b5cf6' : '#6366f1',
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.hbarValue}>{p.count}</Text>
                </View>
              ))}
            </View>
          ) : (
            <EmptyChart
              icon="package"
              message={userRole === 'warehouse' ? 'No transfer data yet' : 'No sales data yet'}
            />
          )}
        </Card>

        {userRole !== 'warehouse' && pieCategory.length > 0 && (
          <Card>
            <Text style={styles.cardTitle}>Sales by Category (7d)</Text>
            <View style={{ alignItems: 'center', marginTop: 8 }}>
              <PieChart
                data={pieCategory}
                width={CHART_WIDTH}
                height={190}
                chartConfig={chartConfig}
                accessor="population"
                backgroundColor="transparent"
                paddingLeft="8"
                absolute
                hasLegend
              />
            </View>
          </Card>
        )}

        {userRole === 'admin' && pieExpenses.length > 0 && (
          <Card>
            <Text style={styles.cardTitle}>Expenses by Category (7d)</Text>
            <View style={{ alignItems: 'center', marginTop: 8 }}>
              <PieChart
                data={pieExpenses}
                width={CHART_WIDTH}
                height={190}
                chartConfig={chartConfig}
                accessor="population"
                backgroundColor="transparent"
                paddingLeft="8"
                absolute
                hasLegend
              />
            </View>
          </Card>
        )}

        {userRole === 'warehouse' && (
          <Card>
            <View style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Feather name="package" size={40} color="#cbd5e1" />
              <Text style={{ fontSize: 12, color: '#94a3b8', marginTop: 8, textAlign: 'center' }}>
                Warehouse focuses on transfers and stock management.
              </Text>
            </View>
          </Card>
        )}

        {userRole !== 'admin' && userRole !== 'warehouse' && (
          <Card>
            <View style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Feather name="credit-card" size={40} color="#cbd5e1" />
              <Text style={{ fontSize: 12, color: '#94a3b8', marginTop: 8, textAlign: 'center' }}>
                Expense data is only visible to admin.
              </Text>
            </View>
          </Card>
        )}

        {/* RECENT */}
        <Card>
          <CardHeader
            title={userRole === 'warehouse' ? 'Recent Transfers' : 'Recent Sales'}
            icon={userRole === 'warehouse' ? 'repeat' : 'shopping-cart'}
          />
          {recentSales.length > 0 ? (
            <View style={{ marginTop: 6, gap: 8 }}>
              {recentSales.map((item, idx) => (
                <View key={idx} style={styles.recentRow}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.recentName} numberOfLines={1}>
                      {item.customerName ||
                        (item.source === 'website' ? 'Website Order' : 'Walk-in')}
                    </Text>
                    <Text style={styles.recentDate} numberOfLines={1}>
                      {item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}
                    </Text>
                    {item.source === 'website' && (
                      <Text style={styles.recentOnline}>(Online)</Text>
                    )}
                  </View>
                  <View style={{ alignItems: 'flex-end', marginLeft: 8 }}>
                    <Text style={styles.recentAmount}>
                      {userRole === 'warehouse'
                        ? `${Number(item.total) || 0} units`
                        : formatCurrency(item.total)}
                    </Text>
                    {item.paymentMethod && (
                      <View
                        style={[
                          styles.payBadge,
                          {
                            backgroundColor:
                              item.paymentMethod === 'cash'
                                ? '#d1fae5'
                                : item.paymentMethod === 'M-Pesa'
                                ? '#f3e8ff'
                                : '#dbeafe',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.payBadgeText,
                            {
                              color:
                                item.paymentMethod === 'cash'
                                  ? '#065f46'
                                  : item.paymentMethod === 'M-Pesa'
                                  ? '#6b21a8'
                                  : '#1e40af',
                            },
                          ]}
                        >
                          {item.paymentMethod}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <EmptyChart
              icon="inbox"
              message={`No ${userRole === 'warehouse' ? 'transfers' : 'sales'} yet`}
            />
          )}
        </Card>

        {/* FOOTER STATS */}
        <View style={{ gap: 10 }}>
          <View style={styles.footerCard}>
            <View style={[styles.footerIcon, { backgroundColor: '#dbeafe' }]}>
              <Feather name="trending-up" size={18} color="#2563eb" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.footerLabel}>Avg. Order Value (7d)</Text>
              <Text style={styles.footerValue} numberOfLines={1} adjustsFontSizeToFit>
                {formatCurrency(stats.averageOrderValue)}
              </Text>
            </View>
          </View>

          <View style={styles.footerCard}>
            <View style={[styles.footerIcon, { backgroundColor: '#d1fae5' }]}>
              <Feather name="dollar-sign" size={18} color="#059669" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.footerLabel}>Transactions (7d)</Text>
              <Text style={styles.footerValue} numberOfLines={1} adjustsFontSizeToFit>
                {stats.totalSales}
              </Text>
            </View>
          </View>

          {userRole === 'admin' ? (
            <View style={styles.footerCard}>
              <View style={[styles.footerIcon, { backgroundColor: '#f3e8ff' }]}>
                <Feather name="pie-chart" size={18} color="#9333ea" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.footerLabel}>Profit Margin (After Tax)</Text>
                <Text style={styles.footerValue} numberOfLines={1} adjustsFontSizeToFit>
                  {(stats.profitMargin || 0).toFixed(1)}%
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.footerCard}>
              <View style={[styles.footerIcon, { backgroundColor: '#e2e8f0' }]}>
                <Feather name="package" size={18} color="#64748b" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.footerLabel}>Products in Stock</Text>
                <Text style={styles.footerValue} numberOfLines={1} adjustsFontSizeToFit>
                  {stats.totalProducts}
                </Text>
              </View>
            </View>
          )}
        </View>

        <TouchableOpacity
          style={styles.bottomLogout}
          onPress={handleLogout}
          disabled={loggingOut}
          activeOpacity={0.85}
        >
          {loggingOut ? (
            <ActivityIndicator size="small" color="#dc2626" />
          ) : (
            <Feather name="log-out" size={16} color="#dc2626" />
          )}
          <Text style={styles.bottomLogoutText}>
            {loggingOut ? 'Logging out…' : 'Log Out'}
          </Text>
        </TouchableOpacity>

        <View style={{ height: 24 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },
  scrollContent: { padding: 14, paddingBottom: 40 },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  loadingSpinner: {
    width: 78,
    height: 78,
    borderRadius: 39,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
  },
  loadingText: { fontSize: 17, fontWeight: '700', color: '#334155', textAlign: 'center' },
  loadingSubtext: { fontSize: 12, color: '#64748b', marginTop: 4, textAlign: 'center' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef3c7',
    borderColor: '#fcd34d',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  errorBannerText: { flex: 1, fontSize: 12, color: '#92400e', fontWeight: '500' },
  errorBannerRetry: { fontSize: 12, color: '#b45309', fontWeight: '700' },

  headerBanner: {
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    shadowColor: '#3b82f6',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
    elevation: 5,
  },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#fff', lineHeight: 26 },
  headerSub: {
    fontSize: 12,
    color: 'rgba(219,234,254,0.95)',
    lineHeight: 17,
    marginTop: 4,
  },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 10 },
  dateText: { color: 'rgba(255,255,255,0.85)', fontSize: 11, flexShrink: 1 },

  roleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  roleChipText: { color: '#fff', fontSize: 10, fontWeight: '700' },

  headerActions: { flexDirection: 'row', gap: 8 },
  headerActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },

  attendanceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 12,
    padding: 10,
    marginTop: 14,
  },
  attendanceIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  attendanceTitle: { color: '#fff', fontSize: 13, fontWeight: '700' },
  attendanceSub: { color: 'rgba(255,255,255,0.75)', fontSize: 10, marginTop: 1 },

  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  statCard: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  statIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  statLabel: { fontSize: 11, color: '#64748b', fontWeight: '500', marginBottom: 2 },
  statValue: { fontSize: 15, fontWeight: '800', color: '#1e293b' },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  chart: { marginLeft: -8, borderRadius: 12 },

  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 14,
    marginTop: 8,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendLabel: { fontSize: 11, color: '#64748b', fontWeight: '500' },

  emptyChart: { alignItems: 'center', paddingVertical: 32 },
  emptyChartText: { fontSize: 12, color: '#94a3b8', marginTop: 8 },

  hbarRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  hbarLabel: { width: 92, fontSize: 12, color: '#334155', fontWeight: '600' },
  hbarTrack: {
    flex: 1,
    height: 10,
    backgroundColor: '#f1f5f9',
    borderRadius: 5,
    overflow: 'hidden',
    marginHorizontal: 8,
  },
  hbarFill: { height: '100%', borderRadius: 5 },
  hbarValue: { width: 32, textAlign: 'right', fontSize: 12, fontWeight: '700', color: '#1e293b' },

  recentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 10,
    backgroundColor: '#f8fafc',
    borderRadius: 10,
  },
  recentName: { fontSize: 13, fontWeight: '600', color: '#1e293b' },
  recentDate: { fontSize: 10, color: '#64748b', marginTop: 2 },
  recentOnline: { fontSize: 10, color: '#2563eb', fontWeight: '600', marginTop: 2 },
  recentAmount: { fontSize: 13, fontWeight: '700', color: '#1e293b' },
  payBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, marginTop: 4 },
  payBadgeText: { fontSize: 10, fontWeight: '600' },

  footerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  footerIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerLabel: { fontSize: 11, color: '#64748b', fontWeight: '500' },
  footerValue: { fontSize: 15, fontWeight: '800', color: '#1e293b' },

  bottomLogout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 12,
    paddingVertical: 13,
    marginTop: 16,
  },
  bottomLogoutText: { color: '#dc2626', fontSize: 14, fontWeight: '700' },
});