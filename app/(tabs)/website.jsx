 // screens/Orders.jsx
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
  Image,
  ActivityIndicator,
  Alert,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  Dimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import * as Print from 'expo-print';
import * as FileSystem from 'expo-file-system';
import QRCode from 'react-native-qrcode-svg';
import {
  collection,
  getDocs,
  doc,
  updateDoc,
  deleteDoc,
  getDoc,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { db, auth } from '../../firebase';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// ==================== HELPERS ====================
const formatCurrency = (v) => `KSh ${Number(v || 0).toLocaleString()}`;

const formatDate = (timestamp) => {
  if (!timestamp) return 'N/A';
  if (typeof timestamp.toDate === 'function') return timestamp.toDate().toLocaleString();
  try {
    const date = new Date(timestamp);
    if (!isNaN(date.getTime())) return date.toLocaleString();
  } catch {}
  return 'Invalid date';
};

const getItemPrice = (item, orderTotal = 0, totalItems = 1) => {
  const candidates = [
    item.priceAtSale,
    item.unitPrice,
    item.salePrice,
    item.price,
    item.originalPrice,
    item.discountedPrice,
    item.amount,
    item.total,
    item.product?.price,
    item.product?.unitPrice,
  ];
  for (const val of candidates) {
    const num = parseFloat(val);
    if (!isNaN(num) && num > 0) return num;
  }
  if (totalItems === 1 && orderTotal > 0) return orderTotal;
  return 0;
};

const calculateOrderProfit = (order) => {
  if (!order.items) return 0;
  return order.items.reduce(
    (sum, item) => sum + (item.profit || 0) * (item.quantity || 1),
    0
  );
};

const fetchLogoAsBase64 = async (url) => {
  try {
    const localUri = FileSystem.cacheDirectory + 'receipt-logo.png';
    const downloaded = await FileSystem.downloadAsync(url, localUri);
    const base64 = await FileSystem.readAsStringAsync(downloaded.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return `data:image/png;base64,${base64}`;
  } catch (e) {
    console.warn('Logo base64 failed:', e.message);
    return url;
  }
};

// ==================== UI PRIMITIVES ====================
const StatusBadge = ({ status }) => {
  const config = {
    paid: { bg: '#d1fae5', color: '#065f46', icon: 'check-circle' },
    pending: { bg: '#fef3c7', color: '#92400e', icon: 'clock' },
    failed: { bg: '#fee2e2', color: '#991b1b', icon: 'alert-triangle' },
  };
  const c = config[status] || config.pending;
  const label = (status || 'pending').charAt(0).toUpperCase() + (status || 'pending').slice(1);
  return (
    <View style={[styles.pill, { backgroundColor: c.bg }]}>
      <Feather name={c.icon} size={10} color={c.color} />
      <Text style={[styles.pillText, { color: c.color }]}>{label}</Text>
    </View>
  );
};

const ConfirmBadge = ({ confirmed }) => (
  <View
    style={[
      styles.pill,
      { backgroundColor: confirmed ? '#dbeafe' : '#f1f5f9' },
    ]}
  >
    <Feather name={confirmed ? 'shield' : 'shield-off'} size={10} color={confirmed ? '#1e40af' : '#64748b'} />
    <Text style={[styles.pillText, { color: confirmed ? '#1e40af' : '#64748b' }]}>
      {confirmed ? 'Confirmed' : 'Unconfirmed'}
    </Text>
  </View>
);

const StatTile = ({ icon, label, value, color }) => (
  <View style={styles.statTile}>
    <View style={[styles.statIcon, { backgroundColor: color + '22' }]}>
      <Feather name={icon} size={18} color={color} />
    </View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  </View>
);

const InfoRow = ({ icon, label, value, mono }) => (
  <View style={styles.infoRow}>
    <Feather name={icon} size={14} color="#94a3b8" style={{ marginTop: 2 }} />
    <View style={{ flex: 1, marginLeft: 8 }}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text
        style={[
          styles.infoValue,
          mono && { fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' },
        ]}
        numberOfLines={3}
      >
        {value || '-'}
      </Text>
    </View>
  </View>
);

// ==================== MAIN COMPONENT ====================
export default function Orders() {
  const [userRole, setUserRole] = useState(null);
  const [roleLoading, setRoleLoading] = useState(true);
  const [shopName, setShopName] = useState("Jim's Store");

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [expandedOrder, setExpandedOrder] = useState(null);

  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState(null);

  // QR for receipt printing
  const qrRef = useRef(null);
  const [pendingOrderForQR, setPendingOrderForQR] = useState(null);

  // ========== FETCH ROLE ==========
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          const userDoc = await getDoc(doc(db, 'Users', user.uid));
          if (userDoc.exists()) {
            const role = userDoc.data().role || 'admin';
            setUserRole(role);
            if (role === 'admin') setShopName("Jim's Store");
            else if (role === 'kilimani') setShopName('Kilimani Store');
            else if (role === 'imenti') setShopName('Imenti Store');
            else setShopName('Shop');
          } else {
            setUserRole('admin');
            setShopName("Jim's Store");
          }
        } catch (error) {
          console.error('Role fetch error:', error);
          setUserRole('admin');
          setShopName("Jim's Store");
        }
      } else {
        setUserRole(null);
        setShopName("Jim's Store");
      }
      setRoleLoading(false);
    });
    return () => unsub();
  }, []);

  // ========== FETCH ORDERS ==========
  const fetchOrders = async () => {
    try {
      const snapshot = await getDocs(collection(db, 'Orders'));
      const ordersData = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        confirmed: d.data().confirmed || false,
      }));
      ordersData.sort((a, b) => {
        const da = a.createdAt?.toDate?.() || new Date(a.createdAt);
        const db = b.createdAt?.toDate?.() || new Date(b.createdAt);
        return db - da;
      });
      setOrders(ordersData);
    } catch (error) {
      console.error('Fetch orders error:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!roleLoading) fetchOrders();
  }, [roleLoading]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchOrders();
  };

  // ========== CRUD ==========
  const updatePaymentStatus = async (orderId, newStatus) => {
    try {
      await updateDoc(doc(db, 'Orders', orderId), { paymentStatus: newStatus });
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, paymentStatus: newStatus } : o)));
      if (selectedOrder?.id === orderId) setSelectedOrder({ ...selectedOrder, paymentStatus: newStatus });
    } catch (error) {
      console.error('Update status error:', error);
      Alert.alert('Error', 'Failed to update order');
    }
  };

  const toggleOrderConfirmation = async (orderId, currentConfirmed) => {
    const newConfirmed = !currentConfirmed;
    try {
      await updateDoc(doc(db, 'Orders', orderId), { confirmed: newConfirmed });
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, confirmed: newConfirmed } : o)));
      if (selectedOrder?.id === orderId) setSelectedOrder({ ...selectedOrder, confirmed: newConfirmed });
    } catch (error) {
      console.error('Toggle confirm error:', error);
      Alert.alert('Error', 'Failed to update confirmation status');
    }
  };

  const deleteOrder = (orderId) => {
    Alert.alert(
      'Delete Order',
      'Are you sure you want to delete this order? This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDoc(doc(db, 'Orders', orderId));
              setOrders((prev) => prev.filter((o) => o.id !== orderId));
              if (selectedOrder?.id === orderId) {
                setSelectedOrder(null);
                setDrawerOpen(false);
              }
            } catch (error) {
              console.error('Delete error:', error);
              Alert.alert('Error', 'Failed to delete order');
            }
          },
        },
      ]
    );
  };

  // ========== FILTERS ==========
  const filteredOrders = orders.filter((order) => {
    const s = search.toLowerCase();
    const matchesSearch =
      order.fullName?.toLowerCase().includes(s) ||
      order.email?.toLowerCase().includes(s) ||
      order.phone?.includes(search) ||
      order.checkoutRequestId?.includes(search) ||
      order.id?.toLowerCase().includes(s);
    const matchesFilter = statusFilter === 'all' || order.paymentStatus === statusFilter;
    return matchesSearch && matchesFilter;
  });

  // ========== STATS ==========
  const totalOrders = orders.length;
  const pendingOrders = orders.filter((o) => o.paymentStatus === 'pending').length;
  const confirmedOrders = orders.filter((o) => o.confirmed).length;
  const totalRevenue = orders
    .filter((o) => o.paymentStatus === 'paid')
    .reduce((sum, o) => sum + parseFloat(o.totalPrice || 0), 0);

  // ========== DRAWER ==========
  const toggleExpand = (orderId) => {
    setExpandedOrder((prev) => (prev === orderId ? null : orderId));
  };

  const handleOpenDrawer = (order) => {
    const totalProfit = calculateOrderProfit(order);
    setSelectedOrder({ ...order, totalProfit });
    setDrawerOpen(true);
  };

  const handleCloseDrawer = () => {
    setDrawerOpen(false);
    setSelectedOrder(null);
  };

  // ========== RECEIPT PRINTING ==========
  const companyInfo = {
    name: 'Tredy Designer Wear',
    address: `${shopName}, Nairobi 00100`,
    phone: '+254 715 471268',
    email: 'info@tredydesignerwear.com',
    logo: 'https://firebasestorage.googleapis.com/v0/b/onward-aeca1.firebasestorage.app/o/logo_tredy-removebg-preview.png?alt=media&token=17d08a0d-7fba-4586-8635-65e8278edb76',
  };

  const getQRDataUrl = () =>
    new Promise((resolve) => {
      if (!qrRef.current) return resolve(null);
      try {
        qrRef.current.toDataURL((data) => resolve(`data:image/png;base64,${data}`));
      } catch {
        resolve(null);
      }
    });

  const buildReceiptHtml = (order, logoUrl, qrDataUrl, format) => {
    const formattedDate = new Date(order.createdAt?.toDate?.() || order.createdAt).toLocaleString('en-KE');
    const qrHtml = qrDataUrl
      ? `<img src="${qrDataUrl}" style="width:100px;height:100px;border:1px solid #ccc;padding:4px;background:#fff;" />`
      : `<div style="font-size:10px;">QR Ref: ${order.id}</div>`;

    const items = order.items || [];
    const orderTotal = parseFloat(order.totalPrice) || 0;
    const totalItemsCount = items.reduce((s, i) => s + (i.quantity || 1), 0) || 1;

    const itemsRows = items
      .map((item) => {
        const unitPrice = getItemPrice(item, orderTotal, totalItemsCount);
        const qty = item.quantity || 1;
        return `<tr>
          <td>${item.title || 'Item'}</td>
          <td>${qty}</td>
          <td>KSh ${unitPrice.toFixed(2)}</td>
          <td>KSh ${(unitPrice * qty).toFixed(2)}</td>
        </tr>`;
      })
      .join('');

    if (format === 'pos') {
      return `<!DOCTYPE html><html><head><meta charset="utf-8"/>
        <style>
          @page { size: 80mm 297mm; margin: 0; }
          body { font-family: 'Courier New', monospace; margin: 0; padding: 5mm 6mm; background: #fff; }
          .header { text-align: center; margin-bottom: 10px; }
          .header img { max-height: 50px; }
          .header h1 { margin: 5px 0; font-size: 16px; }
          .header p { margin: 2px 0; font-size: 12px; }
          hr { border: none; border-top: 1px dashed #000; margin: 8px 0; }
          .details p { margin: 4px 0; font-size: 12px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { text-align: left; padding: 4px 0; }
          .totals { text-align: right; margin-top: 8px; }
          .footer { text-align: center; margin-top: 10px; font-size: 10px; }
          .qr { text-align: center; margin: 12px 0; padding: 8px; border: 1px solid #eee; }
        </style></head><body>
        <div class="header">
          <img src="${logoUrl}" />
          <h1>${companyInfo.name}</h1>
          <p>${companyInfo.address}</p>
          <p>Tel: ${companyInfo.phone} | Email: ${companyInfo.email}</p>
        </div>
        <hr />
        <div class="details">
          <p><strong>ORDER RECEIPT</strong></p>
          <p>Order ID: ${order.id}</p>
          <p>Date: ${formattedDate}</p>
          <p>Customer: ${order.fullName}</p>
          <p>Phone: ${order.phone}</p>
          <p>Email: ${order.email}</p>
          <p>Address: ${order.address}, ${order.city}</p>
          <p>Payment: ${(order.paymentStatus || '').toUpperCase()}</p>
          <p>Confirmation: ${order.confirmed ? 'Confirmed' : 'Not Confirmed'}</p>
          ${order.mpesaReceipt ? `<p>M-Pesa Receipt: ${order.mpesaReceipt}</p>` : ''}
          ${order.notes ? `<p>Notes: ${order.notes}</p>` : ''}
        </div>
        <hr />
        <table><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
        <tbody>${itemsRows}</tbody></table>
        <hr />
        <div class="totals">
          <p><strong>Total: KSh ${orderTotal.toFixed(2)}</strong></p>
        </div>
        <div class="qr"><p>Scan QR for order reference</p>${qrHtml}</div>
        <div class="footer"><p>Thank you for shopping with us!</p><p>${companyInfo.phone}</p></div>
        </body></html>`;
    }

    return `<!DOCTYPE html><html><head><meta charset="utf-8"/>
      <style>
        @page { size: A4; margin: 15mm; }
        body { font-family: Arial, sans-serif; margin: 0; padding: 0; background: #fff; }
        .header { text-align: center; margin-bottom: 20px; }
        .header img { max-height: 80px; }
        table { width: 100%; border-collapse: collapse; margin: 20px 0; }
        th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
        th { background: #f2f2f2; }
        .totals { text-align: right; margin-top: 20px; }
        .footer { text-align: center; margin-top: 30px; font-size: 12px; }
        .qr { text-align: center; margin: 20px 0; padding: 10px; border: 1px solid #ddd; display: inline-block; }
      </style></head><body>
      <div class="header">
        <img src="${logoUrl}" />
        <h1>${companyInfo.name}</h1>
        <p>${companyInfo.address} | Tel: ${companyInfo.phone} | ${companyInfo.email}</p>
      </div>
      <hr />
      <p><strong>Order ID:</strong> ${order.id}</p>
      <p><strong>Date:</strong> ${formattedDate}</p>
      <p><strong>Customer:</strong> ${order.fullName} (${order.phone})</p>
      <p><strong>Email:</strong> ${order.email}</p>
      <p><strong>Address:</strong> ${order.address}, ${order.city}</p>
      <p><strong>Payment Status:</strong> ${(order.paymentStatus || '').toUpperCase()}</p>
      <p><strong>Confirmation:</strong> ${order.confirmed ? 'Confirmed' : 'Not Confirmed'}</p>
      ${order.mpesaReceipt ? `<p><strong>M-Pesa Receipt:</strong> ${order.mpesaReceipt}</p>` : ''}
      ${order.notes ? `<p><strong>Notes:</strong> ${order.notes}</p>` : ''}
      <table><thead><tr><th>Item</th><th>Qty</th><th>Unit Price</th><th>Total</th></tr></thead>
      <tbody>${itemsRows}</tbody></table>
      <div class="totals"><p><strong>Total:</strong> KSh ${orderTotal.toFixed(2)}</p></div>
      <div class="qr"><p>Scan QR for order reference</p>${qrHtml}</div>
      <div class="footer"><p>Thank you for your purchase!</p><p>${companyInfo.phone} | ${companyInfo.email}</p></div>
      </body></html>`;
  };

  const printOrderReceipt = async (order, format) => {
    try {
      setPendingOrderForQR(order);
      await new Promise((r) => setTimeout(r, 120));
      const [logoUrl, qrDataUrl] = await Promise.all([
        fetchLogoAsBase64(companyInfo.logo),
        getQrDataUrl(),
      ]);
      const html = buildReceiptHtml(order, logoUrl, qrDataUrl, format);
      await Print.printAsync({ html });
    } catch (err) {
      console.error('Print error:', err);
      Alert.alert('Print failed', String(err?.message || err));
    } finally {
      setPendingOrderForQR(null);
    }
  };

  const openPrintModal = (order) => {
    setReceiptOrder(order);
    setShowReceiptModal(true);
  };

  // ========== LOADING ==========
  if (loading || roleLoading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.loadingContainer}>
          <LinearGradient colors={['#6366f1', '#3b82f6']} style={styles.loadingSpinner}>
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Loading orders...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ========== RENDER ==========
  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Header Banner */}
      <LinearGradient
        colors={['#6366f1', '#3b82f6']}
        style={styles.headerBanner}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
      >
        <View style={styles.shopRow}>
          <View style={styles.shopIcon}>
            <Feather name="home" size={18} color="#16a34a" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shopLabel}>Store</Text>
            <Text style={styles.shopName}>{shopName}</Text>
          </View>
          {userRole === 'admin' && (
            <View style={[styles.pill, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              <Text style={[styles.pillText, { color: '#fff' }]}>Admin View</Text>
            </View>
          )}
        </View>
        <Text style={styles.headerTitle}>Orders Dashboard</Text>
        <Text style={styles.headerSub}>Manage and track all customer orders</Text>
      </LinearGradient>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#6366f1']} />}
        keyboardShouldPersistTaps="handled"
      >
        {/* Stats */}
        <View style={styles.statsGrid}>
          <StatTile icon="package" label="Total Orders" value={totalOrders} color="#6366f1" />
          <StatTile icon="clock" label="Pending" value={pendingOrders} color="#d97706" />
          <StatTile icon="dollar-sign" label="Revenue (Paid)" value={formatCurrency(totalRevenue)} color="#16a34a" />
          <StatTile icon="shield" label="Confirmed" value={confirmedOrders} color="#2563eb" />
        </View>

        {/* Search */}
        <View style={styles.searchBox}>
          <Feather name="search" size={16} color="#94a3b8" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search by name, email, phone, or ID..."
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Feather name="x-circle" size={16} color="#94a3b8" />
            </TouchableOpacity>
          )}
        </View>

        {/* Filter pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 14 }}
        >
          {[
            { id: 'all', label: 'All' },
            { id: 'pending', label: 'Pending', color: '#d97706' },
            { id: 'paid', label: 'Paid', color: '#16a34a' },
            { id: 'failed', label: 'Failed', color: '#dc2626' },
          ].map((f) => {
            const active = statusFilter === f.id;
            return (
              <TouchableOpacity
                key={f.id}
                onPress={() => setStatusFilter(f.id)}
                style={[
                  styles.filterPill,
                  active && {
                    backgroundColor: f.color || '#6366f1',
                    borderColor: f.color || '#6366f1',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    active && { color: '#fff', fontWeight: '700' },
                  ]}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Orders List */}
        {filteredOrders.length === 0 ? (
          <View style={styles.emptyState}>
            <Feather name="inbox" size={48} color="#cbd5e1" />
            <Text style={styles.emptyText}>No orders match your criteria</Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {filteredOrders.map((order) => {
              const profit = calculateOrderProfit(order);
              const isExpanded = expandedOrder === order.id;
              const orderTotal = parseFloat(order.totalPrice) || 0;
              const totalItemsCount = order.items?.reduce((s, i) => s + (i.quantity || 1), 0) || 1;

              return (
                <View key={order.id} style={styles.orderCard}>
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => toggleExpand(order.id)}
                    style={styles.orderHeaderRow}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.orderTopRow}>
                        <Text style={styles.orderId}>#{order.id.slice(0, 8)}</Text>
                        <Text style={styles.orderDate}>{formatDate(order.createdAt)}</Text>
                      </View>
                      <Text style={styles.orderCustomer} numberOfLines={1}>{order.fullName || 'Guest'}</Text>
                      <Text style={styles.orderEmail} numberOfLines={1}>{order.email || 'No email'}</Text>
                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                        <StatusBadge status={order.paymentStatus} />
                        <ConfirmBadge confirmed={order.confirmed} />
                      </View>
                    </View>
                    <View style={{ alignItems: 'flex-end', marginLeft: 10 }}>
                      <Text style={styles.orderTotal}>{formatCurrency(orderTotal)}</Text>
                      <Text style={[styles.orderProfit, { color: profit >= 0 ? '#16a34a' : '#dc2626' }]}>
                        {profit >= 0 ? '+' : ''}KSh {profit.toFixed(0)}
                      </Text>
                      <Feather
                        name={isExpanded ? 'chevron-up' : 'chevron-down'}
                        size={18}
                        color="#94a3b8"
                        style={{ marginTop: 8 }}
                      />
                    </View>
                  </TouchableOpacity>

                  {/* Action Buttons */}
                  <View style={styles.actionsRow}>
                    <TouchableOpacity
                      style={[styles.actionBtn, { backgroundColor: '#e0e7ff' }]}
                      onPress={() => handleOpenDrawer(order)}
                    >
                      <Feather name="eye" size={14} color="#4338ca" />
                      <Text style={[styles.actionBtnText, { color: '#4338ca' }]}>View</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.actionBtn, { backgroundColor: '#d1fae5' }]}
                      onPress={() => openPrintModal(order)}
                    >
                      <Feather name="printer" size={14} color="#047857" />
                      <Text style={[styles.actionBtnText, { color: '#047857' }]}>Print</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.actionBtn,
                        { backgroundColor: order.confirmed ? '#fef3c7' : '#dbeafe' },
                      ]}
                      onPress={() => toggleOrderConfirmation(order.id, order.confirmed)}
                    >
                      <Feather
                        name={order.confirmed ? 'shield-off' : 'shield'}
                        size={14}
                        color={order.confirmed ? '#b45309' : '#1e40af'}
                      />
                      <Text
                        style={[
                          styles.actionBtnText,
                          { color: order.confirmed ? '#b45309' : '#1e40af' },
                        ]}
                      >
                        {order.confirmed ? 'Unconfirm' : 'Confirm'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.actionBtn, { backgroundColor: '#fee2e2' }]}
                      onPress={() => deleteOrder(order.id)}
                    >
                      <Feather name="trash-2" size={14} color="#dc2626" />
                      <Text style={[styles.actionBtnText, { color: '#dc2626' }]}>Delete</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Expanded Items */}
                  {isExpanded && order.items && order.items.length > 0 && (
                    <View style={styles.expandedBox}>
                      <Text style={styles.expandedTitle}>Order Items</Text>
                      {order.items.map((item, idx) => {
                        const unitPrice = getItemPrice(item, orderTotal, totalItemsCount);
                        const qty = item.quantity || 1;
                        const lineTotal = unitPrice * qty;
                        return (
                          <View key={idx} style={styles.itemRow}>
                            <Image
                              source={{
                                uri: item.image || item.images?.[0] || 'https://via.placeholder.com/48',
                              }}
                              style={styles.itemImg}
                            />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.itemTitle} numberOfLines={1}>{item.title || 'Item'}</Text>
                              <Text style={styles.itemMeta}>
                                Qty {qty} × {formatCurrency(unitPrice)}
                                {item.profit !== undefined && (
                                  <Text style={{ color: item.profit >= 0 ? '#16a34a' : '#dc2626', fontWeight: '700' }}>
                                    {' '}({item.profit >= 0 ? '+' : ''}{Number(item.profit).toFixed(0)})
                                  </Text>
                                )}
                              </Text>
                            </View>
                            <Text style={styles.itemLineTotal}>{formatCurrency(lineTotal)}</Text>
                          </View>
                        );
                      })}
                      <View style={styles.subtotalRow}>
                        <Text style={styles.subtotalLabel}>Subtotal: {formatCurrency(orderTotal)}</Text>
                        <Text
                          style={[
                            styles.subtotalProfit,
                            { color: profit >= 0 ? '#16a34a' : '#dc2626' },
                          ]}
                        >
                          Profit: {profit >= 0 ? '+' : ''}KSh {profit.toFixed(0)}
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Hidden QR for printing */}
      {pendingOrderForQR && (
        <View style={{ height: 0, overflow: 'hidden' }}>
          <QRCode value={pendingOrderForQR.id} size={120} getRef={(c) => { qrRef.current = c; }} />
        </View>
      )}

      {/* ========== DETAIL DRAWER ========== */}
      <Modal
        visible={drawerOpen && !!selectedOrder}
        animationType="slide"
        onRequestClose={handleCloseDrawer}
        statusBarTranslucent
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
          <View style={styles.drawerHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Feather name="package" size={20} color="#6366f1" />
              <Text style={styles.drawerTitle}>Order Details</Text>
            </View>
            <TouchableOpacity onPress={handleCloseDrawer} style={styles.closeBtn}>
              <Feather name="x" size={20} color="#64748b" />
            </TouchableOpacity>
          </View>

          {selectedOrder && (
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
              {/* Customer Info */}
              <View style={styles.infoGrid}>
                <InfoRow icon="user" label="Customer" value={selectedOrder.fullName} />
                <InfoRow icon="mail" label="Email" value={selectedOrder.email} />
                <InfoRow icon="phone" label="Phone" value={selectedOrder.phone} />
                <InfoRow
                  icon="map-pin"
                  label="Address"
                  value={`${selectedOrder.address || ''}, ${selectedOrder.city || ''}`}
                />
              </View>

              {/* Order Meta */}
              <View style={styles.metaBlock}>
                <InfoRow icon="hash" label="Order ID" value={selectedOrder.id} mono />
                <InfoRow icon="calendar" label="Date" value={formatDate(selectedOrder.createdAt)} />
                <View style={styles.metaRow}>
                  <Text style={styles.infoLabel}>Payment Status</Text>
                  <StatusBadge status={selectedOrder.paymentStatus} />
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.infoLabel}>Confirmation</Text>
                  <ConfirmBadge confirmed={selectedOrder.confirmed} />
                </View>
                {selectedOrder.mpesaReceipt && (
                  <InfoRow icon="smartphone" label="M-Pesa Receipt" value={selectedOrder.mpesaReceipt} />
                )}
                {selectedOrder.checkoutRequestId && (
                  <InfoRow icon="hash" label="Checkout Request ID" value={selectedOrder.checkoutRequestId} />
                )}
                {selectedOrder.notes && (
                  <InfoRow icon="file-text" label="Notes" value={selectedOrder.notes} />
                )}
              </View>

              {/* Items */}
              <Text style={styles.sectionTitle}>Items</Text>
              <View style={{ gap: 8, marginBottom: 16 }}>
                {selectedOrder.items?.map((item, idx) => {
                  const orderTotal = parseFloat(selectedOrder.totalPrice) || 0;
                  const totalItemsCount =
                    selectedOrder.items?.reduce((s, i) => s + (i.quantity || 1), 0) || 1;
                  const unitPrice = getItemPrice(item, orderTotal, totalItemsCount);
                  const qty = item.quantity || 1;
                  return (
                    <View key={idx} style={styles.itemRow}>
                      <Image
                        source={{ uri: item.image || item.images?.[0] || 'https://via.placeholder.com/48' }}
                        style={styles.itemImg}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.itemTitle} numberOfLines={1}>{item.title || 'Item'}</Text>
                        <Text style={styles.itemMeta}>
                          Qty {qty} × {formatCurrency(unitPrice)}
                        </Text>
                      </View>
                      <Text style={styles.itemLineTotal}>{formatCurrency(unitPrice * qty)}</Text>
                    </View>
                  );
                })}
              </View>

              {/* Totals */}
              <LinearGradient
                colors={['#e0e7ff', '#dbeafe']}
                style={styles.totalsBox}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
              >
                <View style={styles.totalsRow}>
                  <Text style={styles.totalsLabel}>Total</Text>
                  <Text style={styles.totalsValue}>{formatCurrency(selectedOrder.totalPrice)}</Text>
                </View>
                <View style={styles.totalsRow}>
                  <Text style={styles.totalsLabelSmall}>Total Profit</Text>
                  <Text
                    style={[
                      styles.totalsProfit,
                      { color: selectedOrder.totalProfit >= 0 ? '#16a34a' : '#dc2626' },
                    ]}
                  >
                    {selectedOrder.totalProfit >= 0 ? '+' : ''}KSh{' '}
                    {parseFloat(selectedOrder.totalProfit || 0).toFixed(0)}
                  </Text>
                </View>
              </LinearGradient>

              {/* Actions */}
              <View style={styles.drawerActions}>
                <TouchableOpacity
                  style={[styles.drawerActionBtn, { backgroundColor: '#16a34a' }]}
                  onPress={() => {
                    openPrintModal(selectedOrder);
                    handleCloseDrawer();
                  }}
                >
                  <Feather name="printer" size={16} color="#fff" />
                  <Text style={styles.drawerActionText}>Print Receipt</Text>
                </TouchableOpacity>

                {selectedOrder.paymentStatus === 'pending' && (
                  <>
                    <TouchableOpacity
                      style={[styles.drawerActionBtn, { backgroundColor: '#16a34a' }]}
                      onPress={() => {
                        updatePaymentStatus(selectedOrder.id, 'paid');
                        handleCloseDrawer();
                      }}
                    >
                      <Feather name="check-circle" size={16} color="#fff" />
                      <Text style={styles.drawerActionText}>Mark Paid</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.drawerActionBtn, { backgroundColor: '#dc2626' }]}
                      onPress={() => {
                        updatePaymentStatus(selectedOrder.id, 'failed');
                        handleCloseDrawer();
                      }}
                    >
                      <Feather name="x-circle" size={16} color="#fff" />
                      <Text style={styles.drawerActionText}>Mark Failed</Text>
                    </TouchableOpacity>
                  </>
                )}

                <TouchableOpacity
                  style={[
                    styles.drawerActionBtn,
                    { backgroundColor: selectedOrder.confirmed ? '#d97706' : '#2563eb' },
                  ]}
                  onPress={() => {
                    toggleOrderConfirmation(selectedOrder.id, selectedOrder.confirmed);
                    handleCloseDrawer();
                  }}
                >
                  <Feather
                    name={selectedOrder.confirmed ? 'shield-off' : 'shield'}
                    size={16}
                    color="#fff"
                  />
                  <Text style={styles.drawerActionText}>
                    {selectedOrder.confirmed ? 'Unconfirm' : 'Confirm'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerActionBtn, { backgroundColor: '#e2e8f0' }]}
                  onPress={() => {
                    deleteOrder(selectedOrder.id);
                    handleCloseDrawer();
                  }}
                >
                  <Feather name="trash-2" size={16} color="#475569" />
                  <Text style={[styles.drawerActionText, { color: '#475569' }]}>Delete</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}
        </SafeAreaView>
      </Modal>

      {/* ========== PRINT MODAL ========== */}
      <Modal
        visible={showReceiptModal && !!receiptOrder}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowReceiptModal(false);
          setReceiptOrder(null);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={styles.printCard}>
            <View style={styles.printHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Feather name="file-text" size={20} color="#1e293b" />
                <Text style={styles.printTitle}>Print Receipt</Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setShowReceiptModal(false);
                  setReceiptOrder(null);
                }}
                style={styles.closeBtn}
              >
                <Feather name="x" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>

            {receiptOrder && (
              <>
                <View style={styles.qrPreview}>
                  <QRCode value={receiptOrder.id} size={120} />
                  <Text style={styles.qrHint}>Order #{receiptOrder.id.slice(0, 8)}</Text>
                </View>
                <Text style={styles.printInfo}>Customer: {receiptOrder.fullName}</Text>
                <Text style={styles.printInfo}>
                  Total: {formatCurrency(receiptOrder.totalPrice)}
                </Text>

                <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
                  <TouchableOpacity
                    style={[styles.printBtn, { backgroundColor: '#f97316' }]}
                    onPress={() => {
                      printOrderReceipt(receiptOrder, 'pos');
                      setShowReceiptModal(false);
                      setReceiptOrder(null);
                    }}
                  >
                    <Feather name="printer" size={16} color="#fff" />
                    <Text style={styles.printBtnText}>POS</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.printBtn, { backgroundColor: '#2563eb' }]}
                    onPress={() => {
                      printOrderReceipt(receiptOrder, 'a4');
                      setShowReceiptModal(false);
                      setReceiptOrder(null);
                    }}
                  >
                    <Feather name="printer" size={16} color="#fff" />
                    <Text style={styles.printBtnText}>A4</Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  onPress={() => {
                    setShowReceiptModal(false);
                    setReceiptOrder(null);
                  }}
                  style={styles.cancelBtn}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingSpinner: {
    width: 78,
    height: 78,
    borderRadius: 39,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  loadingText: { color: '#475569', fontSize: 14, fontWeight: '600' },

  // Header
  headerBanner: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 22,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  shopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 12,
    padding: 10,
    marginBottom: 14,
  },
  shopIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  shopLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 10 },
  shopName: { color: '#fff', fontSize: 14, fontWeight: '800' },
  headerTitle: { color: '#fff', fontSize: 22, fontWeight: '800' },
  headerSub: { color: 'rgba(219,234,254,0.9)', fontSize: 12, marginTop: 3 },

  // Stats
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  statTile: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  statIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  statLabel: { fontSize: 10, color: '#64748b', fontWeight: '500' },
  statValue: { fontSize: 15, fontWeight: '800', color: '#0f172a', marginTop: 1 },

  // Search
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 14,
    height: 46,
    marginBottom: 12,
  },
  searchInput: { flex: 1, fontSize: 13, color: '#0f172a' },

  // Filter pills
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  filterPillText: { fontSize: 12, fontWeight: '600', color: '#475569' },

  // Order card
  orderCard: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  orderHeaderRow: { flexDirection: 'row', padding: 14 },
  orderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  orderId: {
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 11,
    color: '#475569',
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  orderDate: { fontSize: 10, color: '#94a3b8' },
  orderCustomer: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  orderEmail: { fontSize: 11, color: '#64748b', marginTop: 1 },
  orderTotal: { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  orderProfit: { fontSize: 11, fontWeight: '700', marginTop: 2 },

  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  actionBtnText: { fontSize: 11, fontWeight: '700' },

  // Expanded
  expandedBox: {
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    backgroundColor: '#f8fafc',
    padding: 14,
  },
  expandedTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  itemImg: { width: 42, height: 42, borderRadius: 8, backgroundColor: '#f1f5f9' },
  itemTitle: { fontSize: 12, fontWeight: '700', color: '#1e293b' },
  itemMeta: { fontSize: 10, color: '#64748b', marginTop: 2 },
  itemLineTotal: { fontSize: 12, fontWeight: '700', color: '#0f172a' },
  subtotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    marginTop: 4,
  },
  subtotalLabel: { fontSize: 12, color: '#64748b' },
  subtotalProfit: { fontSize: 12, fontWeight: '800' },

  // Pills
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  pillText: { fontSize: 10, fontWeight: '700' },

  // Empty
  emptyState: {
    alignItems: 'center',
    paddingVertical: 50,
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  emptyText: { color: '#94a3b8', fontSize: 13, marginTop: 10 },

  // Drawer
  drawerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    backgroundColor: '#fff',
  },
  drawerTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    justifyContent: 'center',
    alignItems: 'center',
  },

  infoGrid: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 12,
    gap: 10,
  },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start' },
  infoLabel: { fontSize: 10, color: '#64748b', fontWeight: '600', textTransform: 'uppercase' },
  infoValue: { fontSize: 13, color: '#0f172a', fontWeight: '500', marginTop: 1 },
  metaBlock: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    marginBottom: 16,
    gap: 10,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: { fontSize: 13, fontWeight: '800', color: '#0f172a', marginBottom: 8 },

  totalsBox: { borderRadius: 12, padding: 14, marginBottom: 16 },
  totalsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  totalsLabel: { fontSize: 14, fontWeight: '800', color: '#1e293b' },
  totalsValue: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  totalsLabelSmall: { fontSize: 11, color: '#475569', fontWeight: '600' },
  totalsProfit: { fontSize: 13, fontWeight: '800' },

  drawerActions: { gap: 8 },
  drawerActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 10,
  },
  drawerActionText: { color: '#fff', fontWeight: '700', fontSize: 13 },

  // Print modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  printCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    width: '100%',
    maxWidth: 400,
  },
  printHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  printTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  qrPreview: {
    alignItems: 'center',
    paddingVertical: 16,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    marginBottom: 14,
  },
  qrHint: { fontSize: 11, color: '#64748b', marginTop: 8, fontWeight: '600' },
  printInfo: { fontSize: 13, color: '#475569', textAlign: 'center' },
  printBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 10,
  },
  printBtnText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  cancelBtn: { alignItems: 'center', paddingVertical: 12, marginTop: 6 },
  cancelBtnText: { color: '#64748b', fontWeight: '600', fontSize: 13 },
});