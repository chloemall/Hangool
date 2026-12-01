 // screens/Report.jsx
import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  SafeAreaView,
  RefreshControl,
  Modal,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { LineChart, PieChart } from 'react-native-chart-kit';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';

const SCREEN_WIDTH = Dimensions.get('window').width;
const CHART_WIDTH = SCREEN_WIDTH - 64;
const COLORS = [
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
];

const chartConfig = {
  backgroundGradientFrom: '#ffffff',
  backgroundGradientTo: '#ffffff',
  decimalPlaces: 0,
  color: (opacity = 1) => `rgba(99, 102, 241, ${opacity})`,
  labelColor: (opacity = 1) => `rgba(100, 116, 139, ${opacity})`,
  propsForDots: { r: '3', strokeWidth: '1.5' },
  propsForBackgroundLines: { stroke: '#e5e7eb', strokeDasharray: '3 3' },
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const formatCurrency = (value) => `KSh ${Number(value || 0).toLocaleString()}`;

// ==================== SMALL HELPERS ====================
const SegmentedTabs = ({ tabs, active, onChange }) => (
  <View style={styles.tabsWrapper}>
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.tabsScroll}
    >
      {tabs.map((t) => {
        const isActive = active === t.id;
        return (
          <TouchableOpacity
            key={t.id}
            onPress={() => onChange(t.id)}
            style={[styles.tabBtn, isActive && styles.tabBtnActive]}
          >
            <Feather name={t.icon} size={14} color={isActive ? '#2563eb' : '#64748b'} />
            <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  </View>
);

const SelectModal = ({ visible, title, options, value, onSelect, onClose }) => (
  <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <TouchableOpacity
      style={styles.modalOverlay}
      activeOpacity={1}
      onPress={onClose}
    >
      <View style={styles.pickerCard}>
        <Text style={styles.pickerTitle}>{title}</Text>
        <ScrollView style={{ maxHeight: 380 }}>
          {options.map((opt) => (
            <TouchableOpacity
              key={String(opt.value)}
              style={[styles.pickerOption, value === opt.value && styles.pickerOptionActive]}
              onPress={() => {
                onSelect(opt.value);
                onClose();
              }}
            >
              <Text
                style={[
                  styles.pickerOptionText,
                  value === opt.value && styles.pickerOptionTextActive,
                ]}
              >
                {opt.label}
              </Text>
              {value === opt.value && <Feather name="check" size={16} color="#2563eb" />}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    </TouchableOpacity>
  </Modal>
);

const ChartCard = ({ title, icon, children, style }) => (
  <View style={[styles.card, style]}>
    <View style={styles.cardHeader}>
      <Feather name={icon} size={16} color="#6366f1" />
      <Text style={styles.cardTitle}>{title}</Text>
    </View>
    {children}
  </View>
);

const EmptyChart = ({ icon = 'bar-chart-2', message }) => (
  <View style={styles.emptyChart}>
    <Feather name={icon} size={36} color="#cbd5e1" />
    <Text style={styles.emptyChartText}>{message}</Text>
  </View>
);

const LegendDot = ({ color, label }) => (
  <View style={styles.legendItem}>
    <View style={[styles.legendDot, { backgroundColor: color }]} />
    <Text style={styles.legendLabel}>{label}</Text>
  </View>
);

const ProductList = ({ products, mode, emptyMessage }) => {
  if (products.length === 0) return <EmptyChart icon="inbox" message={emptyMessage} />;

  return (
    <View style={{ gap: 10, marginTop: 6 }}>
      {products.map((p) => {
        const soldColor =
          mode === 'fast' ? '#16a34a' : mode === 'slow' ? '#d97706' : '#dc2626';
        return (
          <View key={p.id} style={styles.productRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.productTitle} numberOfLines={1}>
                {p.title}
              </Text>
              <Text style={styles.productCat}>{p.category}</Text>
              {mode !== 'dormant' && (
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <View style={[styles.smallPill, { backgroundColor: soldColor + '22' }]}>
                    <Text style={[styles.smallPillText, { color: soldColor }]}>
                      Sold: {p.soldQty}
                    </Text>
                  </View>
                  <View style={styles.smallPill}>
                    <Text style={styles.smallPillText}>
                      Rev: {formatCurrency(p.revenue)}
                    </Text>
                  </View>
                </View>
              )}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.stockLabel}>Shop</Text>
              <Text style={styles.stockValue}>{p.shopStock}</Text>
              <Text style={styles.stockLabel}>Warehouse</Text>
              <Text style={styles.stockValue}>{p.warehouseStock}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
};

// ==================== MAIN COMPONENT ====================
export default function Report() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeMainTab, setActiveMainTab] = useState('analytics');
  const [activeInventoryTab, setActiveInventoryTab] = useState('fast');
  const [selectedShop, setSelectedShop] = useState('all');

  const [sales, setSales] = useState([]);
  const [orders, setOrders] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [products, setProducts] = useState([]);

  const [filteredData, setFilteredData] = useState([]);
  const [categorySales, setCategorySales] = useState([]);
  const [expenseCategories, setExpenseCategories] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [monthlyTrends, setMonthlyTrends] = useState([]);
  const [shopComparison, setShopComparison] = useState([]);
  const [summary, setSummary] = useState({
    revenue: 0,
    productProfit: 0,
    operatingExpenses: 0,
    turnoverTax: 0,
    netProfitAfterTax: 0,
    profitMargin: 0,
  });
  const [period, setPeriod] = useState('month');
  const [customMonth, setCustomMonth] = useState('');
  const [customYear, setCustomYear] = useState(new Date().getFullYear());
  const [predictions, setPredictions] = useState([]);

  const [fastMovingProducts, setFastMovingProducts] = useState([]);
  const [slowMovingProducts, setSlowMovingProducts] = useState([]);
  const [dormantProducts, setDormantProducts] = useState([]);

  const [periodModalOpen, setPeriodModalOpen] = useState(false);
  const [shopModalOpen, setShopModalOpen] = useState(false);
  const [monthModalOpen, setMonthModalOpen] = useState(false);

  // ========== DATE RANGE ==========
  const getDateRange = () => {
    const now = new Date();
    let startDate = new Date();
    let endDate = new Date();

    if (period === 'day') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    } else if (period === 'week') {
      const day = now.getDay();
      startDate = new Date(now);
      startDate.setDate(now.getDate() - day);
      startDate.setHours(0, 0, 0, 0);
      endDate = new Date(startDate);
      endDate.setDate(startDate.getDate() + 6);
      endDate.setHours(23, 59, 59, 59);
    } else if (period === 'month') {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1);
      endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
    } else if (period === 'halfYear') {
      const half = now.getMonth() < 6 ? 0 : 6;
      startDate = new Date(now.getFullYear(), half, 1);
      endDate = new Date(now.getFullYear(), half + 6, 0, 23, 59, 59);
    } else if (period === 'year') {
      startDate = new Date(now.getFullYear(), 0, 1);
      endDate = new Date(now.getFullYear(), 11, 31, 23, 59, 59);
    } else if (period === 'custom' && customMonth && customYear) {
      const monthIndex = parseInt(customMonth, 10) - 1;
      startDate = new Date(customYear, monthIndex, 1);
      endDate = new Date(customYear, monthIndex + 1, 0, 23, 59, 59);
    }
    return { startDate, endDate };
  };

  // ========== FETCH ==========
  const fetchData = async () => {
    try {
      setLoading(true);
      const [salesSnap, expensesSnap, productsSnap, ordersSnap] = await Promise.all([
        getDocs(collection(db, 'sales')),
        getDocs(collection(db, 'expenses')),
        getDocs(collection(db, 'products')),
        getDocs(collection(db, 'Orders')),
      ]);

      const salesData = salesSnap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        date: d.data().createdAt?.toDate?.() || new Date(d.data().createdAt),
        amount: d.data().total || 0,
        totalProfit: d.data().totalProfit || 0,
        shop: d.data().shop || 'Unassigned',
      }));

      const ordersData = ordersSnap.docs
        .map((d) => {
          const data = d.data();
          const orderDate = data.createdAt?.toDate?.() || new Date(data.createdAt);
          let totalProfit = data.totalProfit || 0;
          if (!totalProfit && data.items) {
            totalProfit = data.items.reduce((sum, item) => {
              const profit = item.profit || 0;
              return sum + profit * (item.quantity || 1);
            }, 0);
          }
          return {
            id: d.id,
            ...data,
            date: orderDate,
            amount: data.totalPrice || 0,
            totalProfit,
            shop: 'Website',
            source: 'website',
            confirmed: data.confirmed || false,
          };
        })
        .filter((o) => o.confirmed === true);

      const expensesData = expensesSnap.docs
        .map((d) => {
          const data = d.data();
          let expenseDate = null;
          if (data.expenseTimestamp) expenseDate = data.expenseTimestamp.toDate();
          else if (data.expenseDate) expenseDate = new Date(data.expenseDate);
          return {
            id: d.id,
            ...data,
            date: expenseDate,
            amount: data.amount || 0,
            category: data.category || 'Other',
          };
        })
        .filter((e) => e.date !== null);

      const productsData = productsSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
          category: data.category || 'Uncategorized',
          warehouseQuantity: data.quantity ?? 0,
          kilimaniStock: data.kilimaniStock ?? 0,
          imentiStock: data.imentiStock ?? 0,
        };
      });

      setSales(salesData);
      setOrders(ordersData);
      setExpenses(expensesData);
      setProducts(productsData);
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // ========== FILTERS ==========
  const applyFilters = () => {
    const { startDate, endDate } = getDateRange();

    let filteredSales = sales.filter((s) => s.date >= startDate && s.date <= endDate);
    let filteredOrders = orders.filter((o) => o.date >= startDate && o.date <= endDate);

    if (selectedShop !== 'all') {
      const shopName = selectedShop === 'kilimani' ? 'Kilimani Store' : 'Imenti Store';
      filteredSales = filteredSales.filter((s) => s.shop === shopName);
      filteredOrders = [];
    }

    const allRevenue = [...filteredSales, ...filteredOrders];

    const revenue = allRevenue.reduce((s, i) => s + i.amount, 0);
    const productProfit = allRevenue.reduce((s, i) => s + (i.totalProfit || 0), 0);
    const operatingExpenses = expenses
      .filter((e) => e.date && e.date >= startDate && e.date <= endDate)
      .reduce((s, e) => s + e.amount, 0);
    const turnoverTax = revenue * 0.015;
    const netProfitAfterTax = productProfit - operatingExpenses - turnoverTax;
    const profitMargin = revenue ? (netProfitAfterTax / revenue) * 100 : 0;

    setSummary({
      revenue,
      productProfit,
      operatingExpenses,
      turnoverTax,
      netProfitAfterTax,
      profitMargin,
    });

    const chartMap = new Map();
    const currentDate = new Date(startDate);
    while (currentDate <= endDate) {
      const key = currentDate.toISOString().slice(0, 10);
      chartMap.set(key, { date: key, sales: 0, expenses: 0, profit: 0 });
      currentDate.setDate(currentDate.getDate() + 1);
    }
    allRevenue.forEach((item) => {
      const key = item.date.toISOString().slice(0, 10);
      if (chartMap.has(key)) chartMap.get(key).sales += item.amount;
    });
    expenses.forEach((exp) => {
      if (exp.date && exp.date >= startDate && exp.date <= endDate) {
        const key = exp.date.toISOString().slice(0, 10);
        if (chartMap.has(key)) chartMap.get(key).expenses += exp.amount;
      }
    });
    const chartData = Array.from(chartMap.values()).map((item) => ({
      ...item,
      profit: item.sales - item.expenses,
    }));
    setFilteredData(chartData);

    const categoryRevenue = {};
    allRevenue.forEach((item) => {
      (item.items || []).forEach((product) => {
        const productId = product.id || product.productNo;
        const matched = products.find((p) => p.id === productId || p.productNo === productId);
        const cat = matched?.category || 'Uncategorized';
        const itemTotal = (product.price || 0) * (product.quantity || 1);
        categoryRevenue[cat] = (categoryRevenue[cat] || 0) + itemTotal;
      });
    });
    setCategorySales(
      Object.entries(categoryRevenue)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value)
    );

    const filteredExpenses = expenses.filter(
      (e) => e.date && e.date >= startDate && e.date <= endDate
    );
    const expCatMap = {};
    filteredExpenses.forEach((exp) => {
      const cat = exp.category || 'Other';
      expCatMap[cat] = (expCatMap[cat] || 0) + exp.amount;
    });
    setExpenseCategories(
      Object.entries(expCatMap)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value)
    );

    const productRevenue = {};
    allRevenue.forEach((item) => {
      (item.items || []).forEach((product) => {
        const id = product.id || product.productNo;
        const title = product.title || 'Unknown';
        const itemTotal = (product.price || 0) * (product.quantity || 1);
        if (!productRevenue[id]) productRevenue[id] = { title, revenue: 0 };
        productRevenue[id].revenue += itemTotal;
      });
    });
    setTopProducts(
      Object.values(productRevenue)
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5)
    );

    const monthlyMap = new Map();
    allRevenue.forEach((item) => {
      const key = `${item.date.getFullYear()}-${item.date.getMonth() + 1}`;
      if (!monthlyMap.has(key)) monthlyMap.set(key, { month: key, revenue: 0, profit: 0 });
      monthlyMap.get(key).revenue += item.amount;
      monthlyMap.get(key).profit += item.totalProfit || 0;
    });
    filteredExpenses.forEach((exp) => {
      const key = `${exp.date.getFullYear()}-${exp.date.getMonth() + 1}`;
      if (monthlyMap.has(key)) monthlyMap.get(key).profit -= exp.amount;
      else monthlyMap.set(key, { month: key, revenue: 0, profit: -exp.amount });
    });
    setMonthlyTrends(
      Array.from(monthlyMap.values())
        .sort((a, b) => a.month.localeCompare(b.month))
        .slice(-6)
    );

    const shopMap = new Map();
    ['Kilimani Store', 'Imenti Store', 'Website'].forEach((shop) =>
      shopMap.set(shop, { shop, revenue: 0, profit: 0 })
    );
    filteredSales.forEach((sale) => {
      const shopName = sale.shop || 'Unassigned';
      if (shopMap.has(shopName)) {
        shopMap.get(shopName).revenue += sale.amount;
        shopMap.get(shopName).profit += sale.totalProfit || 0;
      }
    });
    filteredOrders.forEach((order) => {
      if (shopMap.has('Website')) {
        shopMap.get('Website').revenue += order.amount;
        shopMap.get('Website').profit += order.totalProfit || 0;
      }
    });
    setShopComparison(
      Array.from(shopMap.values())
        .filter((i) => i.revenue > 0 || i.profit !== 0)
        .map((i) => ({
          shop:
            i.shop === 'Kilimani Store'
              ? 'Kilimani'
              : i.shop === 'Imenti Store'
              ? 'Imenti'
              : i.shop,
          revenue: i.revenue,
          profit: i.profit,
        }))
    );

    if (period === 'month' || period === 'custom') generatePredictions(allRevenue);
    else setPredictions([]);

    analyzeInventory(allRevenue);
  };

  const generatePredictions = (allRevenue) => {
    const monthly = {};
    allRevenue.forEach((item) => {
      const key = `${item.date.getFullYear()}-${item.date.getMonth() + 1}`;
      monthly[key] = (monthly[key] || 0) + item.amount;
    });
    const months = Object.keys(monthly).sort();
    if (months.length < 2) {
      setPredictions([]);
      return;
    }
    const values = months.map((m) => monthly[m]);
    const n = values.length;
    let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumX2 += i * i;
    }
    const b = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const a = (sumY - b * sumX) / n;
    const lastMonth = new Date();
    const nextMonth = new Date(lastMonth.getFullYear(), lastMonth.getMonth() + 1, 1);
    const pred = [];
    for (let i = 1; i <= 3; i++) {
      const forecast = a + b * (n + i - 1);
      pred.push({
        month: nextMonth.toLocaleString('default', { month: 'short', year: 'numeric' }),
        sales: Math.max(0, Math.round(forecast)),
      });
      nextMonth.setMonth(nextMonth.getMonth() + 1);
    }
    setPredictions(pred);
  };

  const analyzeInventory = (allRevenue) => {
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

    const productSalesQty = {};
    const productRevenueTotal = {};
    const recentRevenue = allRevenue.filter((i) => i.date >= threeMonthsAgo);

    recentRevenue.forEach((item) => {
      (item.items || []).forEach((product) => {
        const id = product.id || product.productNo;
        const qty = product.quantity || 1;
        const revenue = (product.price || 0) * qty;
        productSalesQty[id] = (productSalesQty[id] || 0) + qty;
        productRevenueTotal[id] = (productRevenueTotal[id] || 0) + revenue;
      });
    });

    const fast = [];
    const slow = [];
    const dormant = [];

    products.forEach((product) => {
      const soldQty = productSalesQty[product.id] || 0;
      const revenue = productRevenueTotal[product.id] || 0;
      let shopStock = 0;
      const warehouseStock = product.warehouseQuantity || 0;
      if (selectedShop === 'kilimani') shopStock = product.kilimaniStock || 0;
      else if (selectedShop === 'imenti') shopStock = product.imentiStock || 0;
      else shopStock = (product.kilimaniStock || 0) + (product.imentiStock || 0);

      const item = { ...product, soldQty, revenue, shopStock, warehouseStock };
      if (soldQty === 0) dormant.push(item);
      else if (soldQty > 10) fast.push(item);
      else slow.push(item);
    });

    fast.sort((a, b) => b.soldQty - a.soldQty);
    slow.sort((a, b) => b.soldQty - a.soldQty);
    dormant.sort((a, b) => a.title.localeCompare(b.title));

    setFastMovingProducts(fast);
    setSlowMovingProducts(slow);
    setDormantProducts(dormant);
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    if (sales.length || expenses.length || products.length) applyFilters();
  }, [period, customMonth, customYear, sales, orders, expenses, products, selectedShop]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  // ========== MEMOIZED CHART DATA ==========
  const lineChartData = useMemo(() => {
    const data = filteredData;
    if (!data || data.length === 0) return null;
    const maxPoints = 12;
    const step = Math.max(1, Math.ceil(data.length / maxPoints));
    const sampled = data.filter((_, i) => i % step === 0);

    return {
      labels: sampled.map((d) => d.date.slice(5)),
      datasets: [
        { data: sampled.map((d) => Math.round(d.sales)), color: () => '#10b981', strokeWidth: 2 },
        { data: sampled.map((d) => Math.round(d.expenses)), color: () => '#f59e0b', strokeWidth: 2 },
        { data: sampled.map((d) => Math.round(d.profit)), color: () => '#6366f1', strokeWidth: 2 },
      ],
    };
  }, [filteredData]);

  const monthlyChartData = useMemo(() => {
    if (monthlyTrends.length === 0) return null;
    return {
      labels: monthlyTrends.map((m) => m.month),
      datasets: [
        { data: monthlyTrends.map((m) => Math.round(m.revenue)), color: () => '#10b981', strokeWidth: 2 },
        { data: monthlyTrends.map((m) => Math.round(m.profit)), color: () => '#6366f1', strokeWidth: 2 },
      ],
    };
  }, [monthlyTrends]);

  const pieCategoryData = useMemo(
    () =>
      categorySales.slice(0, 6).map((c, i) => ({
        name: c.name.length > 10 ? c.name.slice(0, 9) + '…' : c.name,
        population: Math.round(c.value),
        color: COLORS[i % COLORS.length],
        legendFontColor: '#64748b',
        legendFontSize: 11,
      })),
    [categorySales]
  );

  const pieExpenseData = useMemo(
    () =>
      expenseCategories.slice(0, 6).map((c, i) => ({
        name: c.name.length > 10 ? c.name.slice(0, 9) + '…' : c.name,
        population: Math.round(c.value),
        color: COLORS[(i + 3) % COLORS.length],
        legendFontColor: '#64748b',
        legendFontSize: 11,
      })),
    [expenseCategories]
  );

  // ========== LOADING ==========
  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.loadingContainer}>
          <LinearGradient
            colors={['#6366f1', '#8b5cf6']}
            style={styles.loadingSpinner}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          >
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Loading reports...</Text>
          <Text style={styles.loadingSub}>Crunching your numbers</Text>
        </View>
      </SafeAreaView>
    );
  }

  const shopOptions = [
    { value: 'all', label: 'All Shops' },
    { value: 'kilimani', label: 'Kilimani Store' },
    { value: 'imenti', label: 'Imenti Store' },
  ];
  const periodOptions = [
    { value: 'day', label: 'Daily' },
    { value: 'week', label: 'Weekly' },
    { value: 'month', label: 'Monthly' },
    { value: 'halfYear', label: 'Half Year' },
    { value: 'year', label: 'Full Year' },
    { value: 'custom', label: 'Custom Month/Year' },
  ];
  const monthOptions = MONTHS.map((m, i) => ({ value: i + 1, label: m }));

  const selectedShopLabel =
    shopOptions.find((o) => o.value === selectedShop)?.label || 'All Shops';
  const selectedPeriodLabel =
    periodOptions.find((o) => o.value === period)?.label || 'Monthly';
  const selectedMonthLabel = customMonth
    ? MONTHS[parseInt(customMonth, 10) - 1]
    : 'Select Month';

  // ========== RENDER ==========
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#6366f1']} />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <LinearGradient
          colors={['#6366f1', '#8b5cf6']}
          style={styles.header}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          <Text style={styles.headerTitle}>Reports & Analytics</Text>
          <Text style={styles.headerSub}>
            Financial performance and inventory insights — confirmed orders only
          </Text>
        </LinearGradient>

        <View style={{ padding: 16 }}>
          {/* Main Tabs */}
          <SegmentedTabs
            tabs={[
              { id: 'analytics', label: 'Analytics', icon: 'grid' },
              { id: 'inventory', label: 'Inventory', icon: 'box' },
            ]}
            active={activeMainTab}
            onChange={setActiveMainTab}
          />

          {/* ==================== ANALYTICS TAB ==================== */}
          {activeMainTab === 'analytics' && (
            <>
              {/* Filters */}
              <View style={styles.filtersCard}>
                <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                  <TouchableOpacity
                    style={styles.filterBtn}
                    onPress={() => setPeriodModalOpen(true)}
                  >
                    <Feather name="calendar" size={14} color="#6366f1" />
                    <Text style={styles.filterBtnText} numberOfLines={1}>
                      {selectedPeriodLabel}
                    </Text>
                    <Feather name="chevron-down" size={14} color="#94a3b8" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.filterBtn}
                    onPress={() => setShopModalOpen(true)}
                  >
                    <Feather name="home" size={14} color="#6366f1" />
                    <Text style={styles.filterBtnText} numberOfLines={1}>
                      {selectedShopLabel}
                    </Text>
                    <Feather name="chevron-down" size={14} color="#94a3b8" />
                  </TouchableOpacity>
                </View>

                {period === 'custom' && (
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                    <TouchableOpacity
                      style={[styles.filterBtn, { flex: 1 }]}
                      onPress={() => setMonthModalOpen(true)}
                    >
                      <Feather name="calendar" size={14} color="#6366f1" />
                      <Text style={styles.filterBtnText} numberOfLines={1}>
                        {selectedMonthLabel}
                      </Text>
                    </TouchableOpacity>
                    <View style={[styles.filterBtn, { flex: 1, gap: 6 }]}>
                      <Feather name="hash" size={14} color="#6366f1" />
                      <Text style={styles.filterBtnText}>{customYear}</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity onPress={() => setCustomYear((y) => y - 1)}>
                          <Feather name="minus" size={14} color="#94a3b8" />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => setCustomYear((y) => y + 1)}>
                          <Feather name="plus" size={14} color="#94a3b8" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                )}

                <Text style={styles.filterHint}>
                  {selectedShop === 'all'
                    ? 'Includes in-store sales and confirmed website orders.'
                    : 'Website orders are excluded when filtering to a specific store.'}
                </Text>
              </View>

              {/* Summary Cards */}
              <View style={styles.summaryGrid}>
                <View style={styles.statCard}>
                  <Feather name="dollar-sign" size={18} color="#6366f1" />
                  <Text style={styles.statLabel}>Revenue</Text>
                  <Text style={[styles.statValue, { color: '#0f172a' }]} numberOfLines={1} adjustsFontSizeToFit>
                    {formatCurrency(summary.revenue)}
                  </Text>
                </View>
                <View style={styles.statCard}>
                  <Feather name="trending-up" size={18} color="#16a34a" />
                  <Text style={styles.statLabel}>Product Profit</Text>
                  <Text style={[styles.statValue, { color: '#16a34a' }]} numberOfLines={1} adjustsFontSizeToFit>
                    {formatCurrency(summary.productProfit)}
                  </Text>
                </View>
                <View style={styles.statCard}>
                  <Feather name="credit-card" size={18} color="#ea580c" />
                  <Text style={styles.statLabel}>Operating Expenses</Text>
                  <Text style={[styles.statValue, { color: '#ea580c' }]} numberOfLines={1} adjustsFontSizeToFit>
                    {formatCurrency(summary.operatingExpenses)}
                  </Text>
                </View>
                <View style={styles.statCard}>
                  <Feather name="file-text" size={18} color="#d97706" />
                  <Text style={styles.statLabel}>Turnover Tax (1.5%)</Text>
                  <Text style={[styles.statValue, { color: '#d97706' }]} numberOfLines={1} adjustsFontSizeToFit>
                    {formatCurrency(summary.turnoverTax)}
                  </Text>
                </View>
                <View style={styles.statCard}>
                  <Feather name="trending-up" size={18} color="#2563eb" />
                  <Text style={styles.statLabel}>Net Profit After Tax</Text>
                  <Text
                    style={[
                      styles.statValue,
                      { color: summary.netProfitAfterTax >= 0 ? '#2563eb' : '#dc2626' },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {formatCurrency(summary.netProfitAfterTax)}
                  </Text>
                </View>
                <View style={styles.statCard}>
                  <Feather name="pie-chart" size={18} color="#16a34a" />
                  <Text style={styles.statLabel}>Profit Margin</Text>
                  <Text
                    style={[
                      styles.statValue,
                      { color: summary.profitMargin >= 0 ? '#16a34a' : '#dc2626' },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {summary.profitMargin.toFixed(2)}%
                  </Text>
                </View>
              </View>

              {/* Shop Comparison — custom horizontal bars */}
              {shopComparison.length > 0 && (
                <ChartCard title="Shop Performance Comparison" icon="home">
                  {shopComparison.map((shop) => {
                    const max =
                      Math.max(
                        ...shopComparison.map((s) => Math.max(s.revenue, s.profit))
                      ) || 1;
                    return (
                      <View key={shop.shop} style={{ marginBottom: 14 }}>
                        <Text style={styles.barTitle}>{shop.shop}</Text>
                        <View style={styles.barLine}>
                          <Text style={styles.barTag}>Rev</Text>
                          <View style={styles.barTrack}>
                            <View
                              style={[
                                styles.barFill,
                                {
                                  width: `${Math.max(2, (shop.revenue / max) * 100)}%`,
                                  backgroundColor: '#10b981',
                                },
                              ]}
                            />
                          </View>
                          <Text style={styles.barValue} numberOfLines={1}>
                            {formatCurrency(shop.revenue)}
                          </Text>
                        </View>
                        <View style={styles.barLine}>
                          <Text style={styles.barTag}>Prf</Text>
                          <View style={styles.barTrack}>
                            <View
                              style={[
                                styles.barFill,
                                {
                                  width: `${Math.max(2, (shop.profit / max) * 100)}%`,
                                  backgroundColor: '#6366f1',
                                },
                              ]}
                            />
                          </View>
                          <Text style={styles.barValue} numberOfLines={1}>
                            {formatCurrency(shop.profit)}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </ChartCard>
              )}

              {/* Revenue vs Expenses vs Profit */}
              <ChartCard title="Revenue vs Expenses vs Profit" icon="bar-chart-2">
                {lineChartData ? (
                  <>
                    <LineChart
                      data={lineChartData}
                      width={CHART_WIDTH}
                      height={240}
                      chartConfig={chartConfig}
                      bezier
                      withShadow={false}
                      withInnerLines
                      withOuterLines={false}
                      fromZero
                      style={styles.chart}
                    />
                    <View style={styles.legendRow}>
                      <LegendDot color="#10b981" label="Sales" />
                      <LegendDot color="#f59e0b" label="Expenses" />
                      <LegendDot color="#6366f1" label="Profit" />
                    </View>
                  </>
                ) : (
                  <EmptyChart message="No data for the selected period" />
                )}
              </ChartCard>

              {/* Pie Charts Row */}
              <View style={{ gap: 12 }}>
                <ChartCard title="Sales by Category" icon="pie-chart">
                  {pieCategoryData.length > 0 ? (
                    <View style={{ alignItems: 'center' }}>
                      <PieChart
                        data={pieCategoryData}
                        width={CHART_WIDTH}
                        height={180}
                        chartConfig={chartConfig}
                        accessor="population"
                        backgroundColor="transparent"
                        paddingLeft="8"
                        absolute
                        hasLegend
                      />
                    </View>
                  ) : (
                    <EmptyChart icon="pie-chart" message="No category data" />
                  )}
                </ChartCard>

                <ChartCard title="Expenses by Category" icon="pie-chart">
                  {pieExpenseData.length > 0 ? (
                    <View style={{ alignItems: 'center' }}>
                      <PieChart
                        data={pieExpenseData}
                        width={CHART_WIDTH}
                        height={180}
                        chartConfig={chartConfig}
                        accessor="population"
                        backgroundColor="transparent"
                        paddingLeft="8"
                        absolute
                        hasLegend
                      />
                    </View>
                  ) : (
                    <EmptyChart icon="pie-chart" message="No expense data" />
                  )}
                </ChartCard>
              </View>

              {/* Top Products */}
              <ChartCard title="Top Selling Products" icon="package">
                {topProducts.length > 0 ? (
                  <View>
                    {topProducts.map((p, i) => {
                      const max = Math.max(...topProducts.map((x) => x.revenue)) || 1;
                      return (
                        <View key={i} style={styles.hbarRow}>
                          <Text style={styles.hbarLabel} numberOfLines={1}>
                            {p.title}
                          </Text>
                          <View style={styles.hbarTrack}>
                            <View
                              style={[
                                styles.hbarFill,
                                {
                                  width: `${Math.max(4, (p.revenue / max) * 100)}%`,
                                  backgroundColor: '#8b5cf6',
                                },
                              ]}
                            />
                          </View>
                          <Text style={styles.hbarValue} numberOfLines={1}>
                            {formatCurrency(p.revenue)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <EmptyChart icon="package" message="No products sold yet" />
                )}
              </ChartCard>

              {/* Monthly Trends */}
              <ChartCard title="Monthly Trends (Last 6 Months)" icon="trending-up">
                {monthlyChartData ? (
                  <>
                    <LineChart
                      data={monthlyChartData}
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
                      <LegendDot color="#10b981" label="Revenue" />
                      <LegendDot color="#6366f1" label="Profit" />
                    </View>
                  </>
                ) : (
                  <EmptyChart message="Not enough monthly data" />
                )}
              </ChartCard>

              {/* Predictions */}
              {(period === 'month' || period === 'custom') && predictions.length > 0 && (
                <ChartCard title="3-Month Sales Forecast" icon="trending-up">
                  <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                    {predictions.map((p, i) => (
                      <LinearGradient
                        key={i}
                        colors={['#dbeafe', '#e0e7ff']}
                        style={styles.forecastCard}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                      >
                        <Text style={styles.forecastMonth}>{p.month}</Text>
                        <Text style={styles.forecastValue} numberOfLines={1} adjustsFontSizeToFit>
                          {formatCurrency(p.sales)}
                        </Text>
                      </LinearGradient>
                    ))}
                  </View>
                  <Text style={styles.forecastNote}>
                    * Based on linear regression of past monthly sales. Actual results may vary.
                  </Text>
                </ChartCard>
              )}
            </>
          )}

          {/* ==================== INVENTORY TAB ==================== */}
          {activeMainTab === 'inventory' && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>
                Product Movement Analysis (Last 3 Months)
              </Text>

              <SegmentedTabs
                tabs={[
                  {
                    id: 'fast',
                    label: `Fast (${fastMovingProducts.length})`,
                    icon: 'zap',
                  },
                  {
                    id: 'slow',
                    label: `Slow (${slowMovingProducts.length})`,
                    icon: 'clock',
                  },
                  {
                    id: 'dormant',
                    label: `Dormant (${dormantProducts.length})`,
                    icon: 'archive',
                  },
                ]}
                active={activeInventoryTab}
                onChange={setActiveInventoryTab}
              />

              {activeInventoryTab === 'fast' && (
                <ProductList
                  products={fastMovingProducts}
                  mode="fast"
                  emptyMessage="No fast moving products found"
                />
              )}
              {activeInventoryTab === 'slow' && (
                <ProductList
                  products={slowMovingProducts}
                  mode="slow"
                  emptyMessage="No slow moving products found"
                />
              )}
              {activeInventoryTab === 'dormant' && (
                <ProductList
                  products={dormantProducts}
                  mode="dormant"
                  emptyMessage="No dormant products found"
                />
              )}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Select Modals */}
      <SelectModal
        visible={periodModalOpen}
        title="Select Period"
        options={periodOptions}
        value={period}
        onSelect={setPeriod}
        onClose={() => setPeriodModalOpen(false)}
      />
      <SelectModal
        visible={shopModalOpen}
        title="Select Shop"
        options={shopOptions}
        value={selectedShop}
        onSelect={setSelectedShop}
        onClose={() => setShopModalOpen(false)}
      />
      <SelectModal
        visible={monthModalOpen}
        title="Select Month"
        options={monthOptions}
        value={parseInt(customMonth, 10) || null}
        onSelect={(v) => setCustomMonth(String(v))}
        onClose={() => setMonthModalOpen(false)}
      />
    </SafeAreaView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingSpinner: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
  },
  loadingText: { fontSize: 17, fontWeight: '700', color: '#334155' },
  loadingSub: { fontSize: 12, color: '#64748b', marginTop: 4 },

  header: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 26,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
  },
  headerTitle: { fontSize: 22, fontWeight: '800', color: '#fff' },
  headerSub: { fontSize: 12, color: 'rgba(219,234,254,0.95)', marginTop: 4 },

  tabsWrapper: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 12,
    overflow: 'hidden',
  },
  tabsScroll: { paddingHorizontal: 8, paddingVertical: 8, gap: 8 },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#f1f5f9',
  },
  tabBtnActive: { backgroundColor: '#dbeafe' },
  tabLabel: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  tabLabelActive: { color: '#2563eb' },

  filtersCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    marginBottom: 12,
  },
  filterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    minWidth: 140,
  },
  filterBtnText: { fontSize: 13, color: '#334155', fontWeight: '600', flex: 1 },
  filterHint: { fontSize: 10, color: '#94a3b8', marginTop: 10, lineHeight: 14 },

  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 12,
  },
  statCard: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  statLabel: { fontSize: 11, color: '#64748b', marginTop: 6, fontWeight: '500' },
  statValue: { fontSize: 15, fontWeight: '800', marginTop: 2 },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 14,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  cardTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b' },

  chart: { marginLeft: -8, borderRadius: 12 },

  legendRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 14,
    marginTop: 8,
    flexWrap: 'wrap',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendLabel: { fontSize: 11, color: '#64748b', fontWeight: '500' },

  emptyChart: { alignItems: 'center', justifyContent: 'center', paddingVertical: 30 },
  emptyChartText: { fontSize: 12, color: '#94a3b8', marginTop: 8 },

  barTitle: { fontSize: 13, fontWeight: '700', color: '#1e293b', marginBottom: 6 },
  barLine: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  barTag: { fontSize: 10, color: '#64748b', fontWeight: '700', width: 30 },
  barTrack: {
    flex: 1,
    height: 10,
    backgroundColor: '#f1f5f9',
    borderRadius: 5,
    overflow: 'hidden',
    marginRight: 8,
  },
  barFill: { height: '100%', borderRadius: 5 },
  barValue: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
    minWidth: 82,
    textAlign: 'right',
  },

  hbarRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  hbarLabel: { width: 90, fontSize: 12, color: '#334155', fontWeight: '600' },
  hbarTrack: {
    flex: 1,
    height: 12,
    backgroundColor: '#f1f5f9',
    borderRadius: 6,
    overflow: 'hidden',
    marginHorizontal: 8,
  },
  hbarFill: { height: '100%', borderRadius: 6 },
  hbarValue: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0f172a',
    minWidth: 84,
    textAlign: 'right',
  },

  forecastCard: {
    flex: 1,
    minWidth: 100,
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
  },
  forecastMonth: { fontSize: 12, color: '#475569', fontWeight: '600' },
  forecastValue: { fontSize: 15, fontWeight: '800', color: '#1e40af', marginTop: 4 },
  forecastNote: {
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 12,
    fontStyle: 'italic',
  },

  smallPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  smallPillText: { fontSize: 10, fontWeight: '600', color: '#475569' },

  productRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  productTitle: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  productCat: { fontSize: 11, color: '#64748b', marginTop: 2 },
  stockLabel: { fontSize: 9, color: '#94a3b8', fontWeight: '600' },
  stockValue: { fontSize: 12, fontWeight: '700', color: '#1e293b', marginBottom: 4 },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  pickerCard: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 8,
    width: '100%',
    maxWidth: 380,
  },
  pickerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  pickerOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  pickerOptionActive: { backgroundColor: '#eff6ff' },
  pickerOptionText: { fontSize: 14, color: '#334155' },
  pickerOptionTextActive: { color: '#2563eb', fontWeight: '700' },
});