 // screens/Sales.jsx
import { Feather } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { onAuthStateChanged } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert,
  Dimensions,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput, TouchableOpacity,
  View
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../../firebase';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// ----- Performance tuning -----
const PRODUCTS_PAGE_SIZE = 100;          // ← load products in small pages
const POS_INITIAL_VISIBLE = 24;
const POS_LOAD_MORE_STEP = 24;
const SEARCH_DEBOUNCE_MS = 250;

const HISTORY_PAGE_SIZE = 20;
const TRANSFERS_PAGE_SIZE = 20;
const DELETED_PAGE_SIZE = 20;

const HISTORY_DEFAULT_DAYS = 30;
const TRANSFERS_DEFAULT_DAYS = 30;
const DELETED_DEFAULT_DAYS = 90;

const BATCH_DELETE_CHUNK = 500;
const AUTH_TIMEOUT_MS = 10000;

const PAY_METHODS = ['cash', 'mpesa', 'bank'];
const HISTORY_FILTERS = ['all', 'daily', 'weekly', 'monthly'];
const KNOWN_ROLES = ['admin', 'kilimani', 'imenti', 'warehouse'];

// Shared cache across screens
let _sharedProductsCache = null;
let _sharedProductsCacheAt = 0;
const PRODUCTS_CACHE_TTL_MS = 60 * 1000;

// ==================== IMAGE URL RESOLVER ====================
// Handles every common Firebase Storage URL format users accidentally store.
const PLACEHOLDER_IMG =
  'https://firebasestorage.googleapis.com/v0/b/onward-aeca1.firebasestorage.app/o/logo_tredy-removebg-preview.png?alt=media&token=17d08a0d-7fba-4586-8635-65e8278edb76';

/**
 * Normalises any image field (string, array, gs:// URL, storage.googleapis.com
 * URL, or already-a-download-URL) into a working HTTPS URL.
 * Returns PLACEHOLDER_IMG if nothing usable is found.
 */
const resolveImageUrl = (raw) => {
  if (!raw) return PLACEHOLDER_IMG;

  // Array → take first
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const resolved = resolveImageUrl(entry);
      if (resolved !== PLACEHOLDER_IMG) return resolved;
    }
    return PLACEHOLDER_IMG;
  }

  const str = String(raw).trim();
  if (!str) return PLACEHOLDER_IMG;

  // Already a proper download URL
  if (str.startsWith('https://firebasestorage.googleapis.com/')) return str;

  // Raw gs:// path → convert to download URL (no token — works for public buckets)
  if (str.startsWith('gs://')) {
    const withoutScheme = str.slice(5);
    const slash = withoutScheme.indexOf('/');
    if (slash === -1) return PLACEHOLDER_IMG;
    const bucket = withoutScheme.slice(0, slash);
    const path = encodeURIComponent(withoutScheme.slice(slash + 1));
    return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${path}?alt=media`;
  }

  // storage.googleapis.com → convert
  if (str.startsWith('https://storage.googleapis.com/')) {
    const rest = str.replace('https://storage.googleapis.com/', '');
    const slash = rest.indexOf('/');
    if (slash === -1) return PLACEHOLDER_IMG;
    const bucket = rest.slice(0, slash);
    const path = encodeURIComponent(rest.slice(slash + 1).split('?')[0]);
    return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${path}?alt=media`;
  }

  // Any other https:// URL — trust it
  if (str.startsWith('https://') || str.startsWith('http://')) return str;

  // Fallback
  return PLACEHOLDER_IMG;
};

// ==================== HELPERS ====================
const getDiscountedPrice = (product) => {
  const original = Number(product.price) || 0;
  const discountPercent = Number(product.discount) || 0;
  if (discountPercent > 0) return original * (1 - discountPercent / 100);
  return original;
};

const formatCurrency = (amount) => `KSh ${Number(amount || 0).toLocaleString()}`;

const daysAgoTimestamp = (days) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(0, 0, 0, 0);
  return Timestamp.fromDate(d);
};

const exportToCSV = async (headers, rows, filename) => {
  try {
    const allRows = [headers, ...rows];
    const csvContent = allRows
      .map((row) =>
        row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
      )
      .join('\n');
    const uri = FileSystem.cacheDirectory + filename;
    await FileSystem.writeAsStringAsync(uri, csvContent, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        mimeType: 'text/csv',
        dialogTitle: 'Export Sales CSV',
        UTI: 'public.comma-separated-values-text',
      });
    } else {
      Alert.alert('Saved', `File saved: ${uri}`);
    }
  } catch (err) {
    console.error('CSV export error:', err);
    Alert.alert('Export failed', String(err?.message || err));
  }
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
    console.warn('Logo base64 failed, using URL:', e.message);
    return url;
  }
};

const withTimeout = (promise, ms, label = 'operation') =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);

// ==================== PRODUCT IMAGE COMPONENT ====================
// Renders a product image with a graceful fallback if the URL fails.
const ProductImage = ({ uri, style, fallbackIcon = 'image' }) => {
  const [errored, setErrored] = useState(false);
  const resolved = useMemo(() => resolveImageUrl(uri), [uri]);

  if (errored) {
    return (
      <View style={[style, { justifyContent: 'center', alignItems: 'center', backgroundColor: '#f1f5f9' }]}>
        <Feather name={fallbackIcon} size={20} color="#94a3b8" />
      </View>
    );
  }

  return (
    <Image
      source={{ uri: resolved }}
      style={style}
      onError={() => setErrored(true)}
      resizeMode="cover"
    />
  );
};

// ==================== UI PRIMITIVES ====================
const Card = ({ children, style }) => (
  <View style={[styles.card, style]}>{children}</View>
);

const Pill = ({ label, color, icon }) => (
  <View style={[styles.pill, { backgroundColor: color + '22' }]}>
    {icon && <Feather name={icon} size={10} color={color} />}
    <Text style={[styles.pillText, { color }]}>{label}</Text>
  </View>
);

const EmptyState = ({ icon = 'inbox', message }) => (
  <View style={styles.emptyState}>
    <Feather name={icon} size={44} color="#cbd5e1" />
    <Text style={styles.emptyText}>{message}</Text>
  </View>
);

const Field = ({ label, value, onChangeText, placeholder, keyboardType }) => (
  <View style={{ marginBottom: 12 }}>
    <Text style={styles.fieldLabel}>{label}</Text>
    <TextInput
      style={styles.input}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#94a3b8"
      keyboardType={keyboardType || 'default'}
      autoCapitalize="none"
    />
  </View>
);

const SelectField = ({ label, value, onSelect, options, placeholder = 'Select' }) => {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TouchableOpacity
        style={[styles.input, styles.selectRow]}
        onPress={() => setOpen(true)}
        activeOpacity={0.7}
      >
        <Text style={{ color: value ? '#1e293b' : '#94a3b8', fontSize: 14 }}>
          {value || placeholder}
        </Text>
        <Feather name="chevron-down" size={16} color="#94a3b8" />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setOpen(false)}
        >
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>{label}</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {options.map((opt) => {
                const v = typeof opt === 'string' ? opt : opt.value;
                const l = typeof opt === 'string' ? opt : opt.label;
                return (
                  <TouchableOpacity
                    key={v}
                    style={[styles.pickerOption, value === v && styles.pickerOptionActive]}
                    onPress={() => {
                      onSelect(v);
                      setOpen(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.pickerOptionText,
                        value === v && styles.pickerOptionTextActive,
                      ]}
                    >
                      {l}
                    </Text>
                    {value === v && <Feather name="check" size={16} color="#2563eb" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
};

const SheetModal = ({ visible, onClose, title, children, footer, maxHeight = '92%' }) => (
  <Modal
    visible={visible}
    transparent
    animationType="slide"
    onRequestClose={onClose}
    statusBarTranslucent
  >
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.sheetOverlay}
    >
      <View style={[styles.sheet, { maxHeight }]}>
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>{title}</Text>
          <TouchableOpacity onPress={onClose} style={styles.sheetClose}>
            <Feather name="x" size={20} color="#64748b" />
          </TouchableOpacity>
        </View>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
        {footer && <View style={styles.sheetFooter}>{footer}</View>}
      </View>
    </KeyboardAvoidingView>
  </Modal>
);

const ConfirmModal = ({ visible, title, message, onConfirm, onCancel, confirmText = 'Confirm', color = '#dc2626', loading }) => (
  <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
    <View style={styles.modalOverlay}>
      <View style={styles.confirmCard}>
        <Text style={styles.confirmTitle}>{title}</Text>
        <Text style={styles.confirmMessage}>{message}</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity onPress={onCancel} style={[styles.ghostBtn, { flex: 1 }]}>
            <Text style={styles.ghostBtnText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onConfirm}
            disabled={loading}
            style={[styles.primaryBtn, { backgroundColor: color, flex: 1, opacity: loading ? 0.7 : 1 }]}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>{confirmText}</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </View>
  </Modal>
);

// ==================== MAIN ====================
export default function Sales() {
  // ---- AUTH STATE ----
  const [userRole, setUserRole] = useState(null);
  const [roleLoading, setRoleLoading] = useState(true);
  const [shopName, setShopName] = useState("Jim's Store");
  const [currentUid, setCurrentUid] = useState(null);

  // ---- LOADING STATE ----
  const [loading, setLoading] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState({ loaded: 0, total: 0 });
  const [loadingError, setLoadingError] = useState(null);

  // ---- TABS ----
  const [activeTab, setActiveTab] = useState('pos');

  // ---- PRODUCTS ----
  const [products, setProducts] = useState([]);
  const [filteredProducts, setFilteredProducts] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [posVisibleCount, setPosVisibleCount] = useState(POS_INITIAL_VISIBLE);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [productsLastDoc, setProductsLastDoc] = useState(null);
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [totalProductsCount, setTotalProductsCount] = useState(0);

  // ---- CART ----
  const [cart, setCart] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [customerInfo, setCustomerInfo] = useState({ name: '', phone: '' });
  const [saleComplete, setSaleComplete] = useState(false);
  const [lastSale, setLastSale] = useState(null);
  const [showReceipt, setShowReceipt] = useState(false);

  // ---- VARIANT MODAL ----
  const [variantModalOpen, setVariantModalOpen] = useState(false);
  const [selectedProductForVariant, setSelectedProductForVariant] = useState(null);
  const [selectedVariantIndex, setSelectedVariantIndex] = useState(0);
  const [variantQuantity, setVariantQuantity] = useState(1);

  // ---- BARGAIN ----
  const [bargainModalOpen, setBargainModalOpen] = useState(false);
  const [bargainItem, setBargainItem] = useState(null);
  const [bargainPrice, setBargainPrice] = useState('');

  // ---- SCAN ----
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanBuffer, setScanBuffer] = useState('');
  const scanInputRef = useRef(null);

  // ---- HISTORY ----
  const [salesHistory, setSalesHistory] = useState([]);
  const [filteredHistory, setFilteredHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyFilter, setHistoryFilter] = useState('all');
  const [historyCurrentPage, setHistoryCurrentPage] = useState(1);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [historyLastDoc, setHistoryLastDoc] = useState(null);
  const itemsPerPage = 10;
  const [reprintSale, setReprintSale] = useState(null);
  const [showReprintModal, setShowReprintModal] = useState(false);
  const historyLoadedRef = useRef(false);

  // ---- DELETED ----
  const [deletedSales, setDeletedSales] = useState([]);
  const [loadingDeleted, setLoadingDeleted] = useState(false);
  const [deletedCurrentPage, setDeletedCurrentPage] = useState(1);
  const [hasMoreDeleted, setHasMoreDeleted] = useState(false);
  const [deletedLastDoc, setDeletedLastDoc] = useState(null);
  const deletedItemsPerPage = 10;
  const [permanentDeleteConfirm, setPermanentDeleteConfirm] = useState(null);
  const deletedLoadedRef = useRef(false);

  // ---- TRANSFERS ----
  const [transferHistory, setTransferHistory] = useState([]);
  const [loadingTransfers, setLoadingTransfers] = useState(false);
  const [transferCurrentPage, setTransferCurrentPage] = useState(1);
  const [hasMoreTransfers, setHasMoreTransfers] = useState(false);
  const [transfersLastDoc, setTransfersLastDoc] = useState(null);
  const transferItemsPerPage = 10;
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferForm, setTransferForm] = useState({
    source: '', target: '', productId: '', variantIndex: 0, quantity: 1,
  });
  const [availableProducts, setAvailableProducts] = useState([]);
  const [availableVariants, setAvailableVariants] = useState([]);
  const transfersLoadedRef = useRef(false);

  // ---- DELETE ALL ----
  const [deleteAllModal, setDeleteAllModal] = useState(false);
  const [deleteAllConfirmText, setDeleteAllConfirmText] = useState('');
  const [deletingAll, setDeletingAll] = useState(false);

  // ---- QR ----
  const qrRef = useRef(null);
  const [pendingSaleForQR, setPendingSaleForQR] = useState(null);

  // ---- GUARD REFS ----
  const authTimeoutRef = useRef(null);
  const fetchedForUidRef = useRef(null);
  const productsLoadingRef = useRef(false);

  // ========== AUTH EFFECT ==========
  useEffect(() => {
    authTimeoutRef.current = setTimeout(() => {
      console.warn('[Sales] Auth timeout — releasing default role');
      setUserRole((prev) => prev || 'admin');
      setRoleLoading(false);
    }, AUTH_TIMEOUT_MS);

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setCurrentUid(null);
        setUserRole(null);
        setRoleLoading(false);
        if (authTimeoutRef.current) {
          clearTimeout(authTimeoutRef.current);
          authTimeoutRef.current = null;
        }
        return;
      }

      setCurrentUid(user.uid);

      try {
        const docSnap = await withTimeout(
          getDoc(doc(db, 'Users', user.uid)),
          8000,
          'getDoc(Users)'
        );

        let role = 'admin';
        if (docSnap.exists()) {
          const data = docSnap.data();
          role = String(data.role || 'admin').trim().toLowerCase();
        }
        if (!KNOWN_ROLES.includes(role)) role = 'admin';

        setUserRole(role);
        if (role === 'admin') setShopName("Jim's Store");
        else if (role === 'kilimani') setShopName('Kilimani Store');
        else if (role === 'imenti') setShopName('Imenti Store');
        else if (role === 'warehouse') setShopName('Warehouse');
        else setShopName('Shop');
      } catch (error) {
        console.error('[Sales] Role fetch error:', error);
        setUserRole('admin');
        setShopName("Jim's Store");
      } finally {
        setRoleLoading(false);
        if (authTimeoutRef.current) {
          clearTimeout(authTimeoutRef.current);
          authTimeoutRef.current = null;
        }
      }
    });

    return () => {
      if (authTimeoutRef.current) {
        clearTimeout(authTimeoutRef.current);
        authTimeoutRef.current = null;
      }
      unsub();
    };
  }, []);

  // ========== FETCH PRODUCTS — paged, fast ==========
  const fetchProductsPage = async (reset = true, lastDocParam = null) => {
    if (productsLoadingRef.current) return;
    productsLoadingRef.current = true;

    if (reset) {
      setLoading(true);
      setLoadingProgress({ loaded: 0, total: 0 });
    } else {
      setLoadingMoreProducts(true);
    }

    try {
      const cacheValid =
        _sharedProductsCache &&
        Date.now() - _sharedProductsCacheAt < PRODUCTS_CACHE_TTL_MS;

      let rawPage;
      let newLastDoc = null;
      let moreAvailable = false;

      if (reset && cacheValid) {
        rawPage = _sharedProductsCache;
        moreAvailable = false;
      } else {
        const constraints = [orderBy('title', 'asc'), limit(PRODUCTS_PAGE_SIZE)];
        if (!reset && lastDocParam) constraints.push(startAfter(lastDocParam));

        const snap = await getDocs(query(collection(db, 'products'), ...constraints));
        rawPage = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        newLastDoc = snap.docs[snap.docs.length - 1] || null;
        moreAvailable = snap.docs.length === PRODUCTS_PAGE_SIZE;

        if (reset) {
          _sharedProductsCache = rawPage;
          _sharedProductsCacheAt = Date.now();
        } else if (_sharedProductsCache) {
          _sharedProductsCache = [..._sharedProductsCache, ...rawPage];
          _sharedProductsCacheAt = Date.now();
        }
      }

      const stockField =
        userRole === 'kilimani' ? 'kilimaniStock'
        : userRole === 'imenti' ? 'imentiStock'
        : 'quantity';

      const normalized = rawPage.map((data) => {
        let variants = data.variants || [];
        if (variants.length === 0) {
          variants = [{
            size: data.size || '',
            color: (data.colors && data.colors.length > 0) ? data.colors[0] : '',
            quantity: data.quantity || 0,
            kilimaniStock: data.kilimaniStock || 0,
            imentiStock: data.imentiStock || 0,
          }];
        }
        const totalStock = variants.reduce(
          (s, v) => s + (parseInt(v[stockField]) || 0), 0
        );

        // Resolve the image ONCE here so every render reuses it
        const imageCandidates = [];
        if (data.image) imageCandidates.push(data.image);
        if (Array.isArray(data.images)) imageCandidates.push(...data.images);
        if (Array.isArray(data.photos)) imageCandidates.push(...data.photos);
        if (data.imageUrl) imageCandidates.push(data.imageUrl);

        const primaryImage = imageCandidates
          .map((c) => resolveImageUrl(c))
          .find((u) => u !== PLACEHOLDER_IMG) || PLACEHOLDER_IMG;

        return {
          id: data.id,
          ...data,
          category: (data.category || 'Uncategorized').trim(),
          variants,
          stock_quantity: totalStock,
          costPrice: parseFloat(data.costPrice) || 0,
          discount: parseFloat(data.discount) || 0,
          image: primaryImage,
        };
      });

      setProducts((prev) => (reset ? normalized : [...prev, ...normalized]));
      setProductsLastDoc(newLastDoc);
      setHasMoreProducts(moreAvailable);
      setLoadingProgress({ loaded: normalized.length, total: moreAvailable ? 0 : normalized.length });

      if (reset) {
        setFilteredProducts(normalized.filter((p) => p.stock_quantity > 0));
        setTotalProductsCount(normalized.length);
      }
    } catch (error) {
      console.error('[Sales] fetchProductsPage error:', error);
      if (reset) setLoadingError('Failed to load products. Pull down to retry.');
    } finally {
      setLoading(false);
      setLoadingMoreProducts(false);
      setRefreshing(false);
      productsLoadingRef.current = false;
    }
  };

  // ========== FETCH TRIGGER ==========
  useEffect(() => {
    if (roleLoading) return;
    if (!currentUid) {
      setLoading(false);
      return;
    }
    if (!userRole) return;
    if (fetchedForUidRef.current === currentUid) return;

    fetchedForUidRef.current = currentUid;
    setLoadingError(null);
    fetchProductsPage(true);
  }, [roleLoading, currentUid, userRole]);

  // ========== LAZY LOAD PER TAB ==========
  useEffect(() => {
    if (loading || !userRole) return;

    if (activeTab === 'history' && !historyLoadedRef.current) {
      historyLoadedRef.current = true;
      loadHistoryPage(true);
    }
    if (activeTab === 'transfers' && !transfersLoadedRef.current) {
      transfersLoadedRef.current = true;
      loadTransfersPage(true);
    }
    if (activeTab === 'deleted' && userRole === 'admin' && !deletedLoadedRef.current) {
      deletedLoadedRef.current = true;
      loadDeletedPage(true);
    }
  }, [activeTab, loading, userRole]);

  // ========== LOAD MORE PRODUCTS ==========
  const loadMoreProducts = () => {
    if (hasMoreProducts && productsLastDoc && !loadingMoreProducts) {
      fetchProductsPage(false, productsLastDoc);
    }
  };

  // ========== HISTORY ==========
  const loadHistoryPage = async (reset = false) => {
    setLoadingHistory(true);
    try {
      const since = daysAgoTimestamp(HISTORY_DEFAULT_DAYS);
      const constraints = [
        where('createdAt', '>=', since),
        orderBy('createdAt', 'desc'),
        limit(HISTORY_PAGE_SIZE),
      ];
      if (!reset && historyLastDoc) constraints.push(startAfter(historyLastDoc));

      const q = query(collection(db, 'sales'), ...constraints);
      const snapshot = await getDocs(q);
      const page = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: d.data().createdAt?.toDate?.() || new Date(d.data().createdAt),
      }));

      const filtered = userRole === 'admin'
        ? page
        : page.filter((s) => s.shop === shopName);

      setSalesHistory((prev) => (reset ? filtered : [...prev, ...filtered]));
      setHasMoreHistory(snapshot.docs.length === HISTORY_PAGE_SIZE);
      setHistoryLastDoc(snapshot.docs[snapshot.docs.length - 1] || null);
    } catch (error) {
      console.error('[Sales] loadHistoryPage error:', error);
      if (reset) Alert.alert('History failed', String(error?.message || error));
    } finally {
      setLoadingHistory(false);
    }
  };

  // ========== TRANSFERS ==========
  const loadTransfersPage = async (reset = false) => {
    setLoadingTransfers(true);
    try {
      const since = daysAgoTimestamp(TRANSFERS_DEFAULT_DAYS);
      const constraints = [
        where('timestamp', '>=', since),
        orderBy('timestamp', 'desc'),
        limit(TRANSFERS_PAGE_SIZE),
      ];
      if (!reset && transfersLastDoc) constraints.push(startAfter(transfersLastDoc));

      const q = query(collection(db, 'transfers'), ...constraints);
      const snapshot = await getDocs(q);
      const page = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        timestamp: d.data().timestamp?.toDate?.() || new Date(d.data().timestamp),
      }));

      const filtered = userRole !== 'admin'
        ? page.filter((t) => t.from === shopName || t.to === shopName)
        : page;

      setTransferHistory((prev) => (reset ? filtered : [...prev, ...filtered]));
      setHasMoreTransfers(snapshot.docs.length === TRANSFERS_PAGE_SIZE);
      setTransfersLastDoc(snapshot.docs[snapshot.docs.length - 1] || null);
    } catch (error) {
      console.error('[Sales] loadTransfersPage error:', error);
      if (reset) Alert.alert('Transfers failed', String(error?.message || error));
    } finally {
      setLoadingTransfers(false);
    }
  };

  // ========== DELETED ==========
  const loadDeletedPage = async (reset = false) => {
    if (userRole !== 'admin') {
      setDeletedSales([]);
      setLoadingDeleted(false);
      return;
    }
    setLoadingDeleted(true);
    try {
      const since = daysAgoTimestamp(DELETED_DEFAULT_DAYS);
      const constraints = [
        where('deletionDate', '>=', since),
        orderBy('deletionDate', 'desc'),
        limit(DELETED_PAGE_SIZE),
      ];
      if (!reset && deletedLastDoc) constraints.push(startAfter(deletedLastDoc));

      const q = query(collection(db, 'deleted_sales'), ...constraints);
      const snapshot = await getDocs(q);
      const page = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        deletionDate: d.data().deletionDate?.toDate?.() || new Date(d.data().deletionDate),
        originalCreatedAt:
          d.data().originalCreatedAt?.toDate?.() || new Date(d.data().originalCreatedAt),
      }));

      setDeletedSales((prev) => (reset ? page : [...prev, ...page]));
      setHasMoreDeleted(snapshot.docs.length === DELETED_PAGE_SIZE);
      setDeletedLastDoc(snapshot.docs[snapshot.docs.length - 1] || null);
    } catch (error) {
      console.error('[Sales] loadDeletedPage error:', error);
      if (reset) Alert.alert('Deleted archive failed', String(error?.message || error));
    } finally {
      setLoadingDeleted(false);
    }
  };

  // ========== SEARCH DEBOUNCE ==========
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [search]);

  // ========== CATEGORIES ==========
  const availableCategories = useMemo(() => {
    const cats = new Set();
    products.forEach((p) => {
      if (p.stock_quantity > 0 && p.category && p.category.trim()) {
        cats.add(p.category.trim());
      }
    });
    return Array.from(cats).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const categoryCounts = useMemo(() => {
    const counts = { all: 0 };
    products.forEach((p) => {
      if (p.stock_quantity > 0) {
        counts.all += 1;
        counts[p.category] = (counts[p.category] || 0) + 1;
      }
    });
    return counts;
  }, [products]);

  // ========== FILTER ==========
  useEffect(() => {
    let inStock = products.filter((p) => p.stock_quantity > 0);
    if (selectedCategory !== 'all') {
      inStock = inStock.filter((p) => p.category === selectedCategory);
    }
    if (debouncedSearch.trim()) {
      const term = debouncedSearch.toLowerCase();
      inStock = inStock.filter((p) =>
        p.title?.toLowerCase().includes(term) ||
        p.productNo?.toLowerCase().includes(term) ||
        p.id?.toLowerCase().includes(term) ||
        p.category?.toLowerCase().includes(term)
      );
    }
    setFilteredProducts(inStock);
  }, [debouncedSearch, products, selectedCategory]);

  useEffect(() => setPosVisibleCount(POS_INITIAL_VISIBLE), [debouncedSearch, selectedCategory]);

  // ========== HISTORY FILTER ==========
  useEffect(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - now.getDay());
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    let filtered = [...salesHistory];
    if (historyFilter === 'daily') filtered = salesHistory.filter((s) => s.createdAt >= today);
    else if (historyFilter === 'weekly') filtered = salesHistory.filter((s) => s.createdAt >= weekStart);
    else if (historyFilter === 'monthly') filtered = salesHistory.filter((s) => s.createdAt >= monthStart);
    setFilteredHistory(filtered);
    setHistoryCurrentPage(1);
  }, [historyFilter, salesHistory]);

  // ========== MEMO ==========
  const visiblePosProducts = useMemo(
    () => filteredProducts.slice(0, posVisibleCount),
    [filteredProducts, posVisibleCount]
  );
  const totalStockDisplay = useMemo(
    () => products.reduce((s, p) => s + (p.stock_quantity || 0), 0),
    [products]
  );

  const totalPages = Math.ceil(filteredHistory.length / itemsPerPage);
  const paginatedHistory = filteredHistory.slice(
    (historyCurrentPage - 1) * itemsPerPage,
    historyCurrentPage * itemsPerPage
  );
  const deletedTotalPages = Math.ceil(deletedSales.length / deletedItemsPerPage);
  const paginatedDeleted = deletedSales.slice(
    (deletedCurrentPage - 1) * deletedItemsPerPage,
    deletedCurrentPage * deletedItemsPerPage
  );
  const transferTotalPages = Math.ceil(transferHistory.length / transferItemsPerPage);
  const paginatedTransfers = transferHistory.slice(
    (transferCurrentPage - 1) * transferItemsPerPage,
    transferCurrentPage * transferItemsPerPage
  );

  const handleLoadMorePos = () => {
    // If we have more products to fetch from Firestore, do that first
    if (hasMoreProducts && posVisibleCount >= filteredProducts.length - 5) {
      loadMoreProducts();
    }
    setPosVisibleCount((p) => p + POS_LOAD_MORE_STEP);
  };
  const hasMorePos = posVisibleCount < filteredProducts.length || hasMoreProducts;

  // ========== CART ==========
  const addVariantToCart = (product, variantIndex, qty) => {
    const variant = product.variants[variantIndex];
    if (!variant) return;
    const stockField = userRole === 'kilimani' ? 'kilimaniStock'
      : userRole === 'imenti' ? 'imentiStock' : 'quantity';
    const available = parseInt(variant[stockField]) || 0;
    if (available <= 0) return Alert.alert('Out of stock', 'This variant is out of stock.');
    if (qty > available) return Alert.alert('Not enough stock', `Available: ${available}`);

    const cartItem = {
      id: product.id, title: product.title, variantIndex,
      size: variant.size || '', color: variant.color || '',
      quantity: qty,
      priceAtSale: getDiscountedPrice(product),
      originalPrice: product.price,
      discountPercent: product.discount || 0,
      costPriceAtSale: parseFloat(product.costPrice) || 0,
      image: product.image || '', productNo: product.productNo || '',
      stockField, negotiatedPrice: null,
    };

    setCart((prev) => {
      const idx = prev.findIndex((i) => i.id === cartItem.id && i.variantIndex === cartItem.variantIndex);
      if (idx !== -1) {
        const existing = prev[idx];
        const newQty = existing.quantity + qty;
        if (newQty > available) {
          Alert.alert('Stock limit', `Cannot add more than available (${available})`);
          return prev;
        }
        const copy = [...prev];
        copy[idx] = { ...existing, quantity: newQty };
        return copy;
      }
      return [...prev, cartItem];
    });

    setVariantModalOpen(false);
    setSelectedProductForVariant(null);
  };

  const updateQuantity = useCallback((productId, variantIndex, delta) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.id === productId && i.variantIndex === variantIndex);
      if (idx === -1) return prev;
      const item = prev[idx];
      const newQty = item.quantity + delta;
      if (newQty < 1) return prev.filter((i) => !(i.id === productId && i.variantIndex === variantIndex));
      const product = products.find((p) => p.id === productId);
      if (!product) return prev;
      const variant = product.variants[variantIndex];
      if (!variant) return prev;
      const available = parseInt(variant[item.stockField]) || 0;
      if (newQty > available) {
        Alert.alert('Stock limit', `Cannot exceed stock (${available})`);
        return prev;
      }
      const copy = [...prev];
      copy[idx] = { ...item, quantity: newQty };
      return copy;
    });
  }, [products]);

  const removeFromCart = useCallback(
    (id, vi) => setCart((prev) => prev.filter((i) => !(i.id === id && i.variantIndex === vi))),
    []
  );

  // ========== BARGAIN ==========
  const openBargainModal = (item) => {
    setBargainItem(item);
    setBargainPrice(item.negotiatedPrice !== null ? String(item.negotiatedPrice) : String(item.priceAtSale));
    setBargainModalOpen(true);
  };

  const applyBargain = () => {
    if (!bargainItem) return;
    const newPrice = parseFloat(bargainPrice);
    if (isNaN(newPrice) || newPrice < 0) return Alert.alert('Invalid', 'Enter a valid price.');
    setCart((prev) => prev.map((item) =>
      item.id === bargainItem.id && item.variantIndex === bargainItem.variantIndex
        ? { ...item, negotiatedPrice: newPrice } : item
    ));
    setBargainModalOpen(false);
    setBargainItem(null);
  };

  // ========== TOTALS ==========
  const subtotal = cart.reduce((s, i) => s + ((i.negotiatedPrice !== null ? i.negotiatedPrice : i.priceAtSale) * i.quantity), 0);
  const total = subtotal;
  const cartProfit = cart.reduce((s, i) => {
    const sell = i.negotiatedPrice !== null ? i.negotiatedPrice : i.priceAtSale;
    return s + ((sell - (i.costPriceAtSale || 0)) * i.quantity);
  }, 0);
  const totalItems = cart.reduce((s, i) => s + i.quantity, 0);
  const vatAmount = subtotal * 0.16;

  // ========== SCAN ==========
  const handleBarcodeScan = useCallback((barcode) => {
    const product = products.find((p) => p.productNo === barcode || p.id === barcode);
    if (!product) return Alert.alert('Not found', `No product with code "${barcode}"`);
    if (product.stock_quantity <= 0) return Alert.alert('Out of stock', `"${product.title}" is out of stock.`);

    const stockField = userRole === 'kilimani' ? 'kilimaniStock'
      : userRole === 'imenti' ? 'imentiStock' : 'quantity';
    const firstInStock = product.variants.findIndex((v) => parseInt(v[stockField]) > 0);
    if (firstInStock === -1) return Alert.alert('Out of stock', `"${product.title}" is out of stock.`);

    setSelectedProductForVariant(product);
    setSelectedVariantIndex(firstInStock);
    setVariantQuantity(1);
    setVariantModalOpen(true);
    setScanModalOpen(false);
    setScanBuffer('');
  }, [products, userRole]);

  // ========== COMPLETE SALE ==========
  const completeSale = async () => {
    if (cart.length === 0) return Alert.alert('Empty cart', 'Add items before completing.');
    setProcessing(true);
    try {
      const batch = writeBatch(db);
      for (const cartItem of cart) {
        const product = products.find((p) => p.id === cartItem.id);
        if (!product) continue;
        const variant = product.variants[cartItem.variantIndex];
        if (!variant) continue;
        const stockField = cartItem.stockField;
        const currentStock = parseInt(variant[stockField]) || 0;
        const newStock = currentStock - cartItem.quantity;
        if (newStock < 0) {
          Alert.alert('Insufficient stock', `${product.title}`);
          setProcessing(false);
          return;
        }
        const updated = product.variants.map((v, idx) =>
          idx === cartItem.variantIndex ? { ...v, [stockField]: newStock } : v
        );
        batch.update(doc(db, 'products', product.id), { variants: updated });
      }
      await batch.commit();

      const saleItems = cart.map((item) => {
        const eff = item.negotiatedPrice !== null ? item.negotiatedPrice : item.priceAtSale;
        return {
          id: item.id, title: item.title, price: eff,
          originalPrice: item.originalPrice, discountPercent: item.discountPercent,
          costPrice: item.costPriceAtSale || 0, quantity: item.quantity,
          productNo: item.productNo, image: item.image,
          profit: (eff - (item.costPriceAtSale || 0)) * item.quantity,
          variantIndex: item.variantIndex, size: item.size, color: item.color,
          negotiated: item.negotiatedPrice !== null,
          originalUnitPrice: item.priceAtSale,
        };
      });
      const totalProfit = saleItems.reduce((s, i) => s + i.profit, 0);
      const saleId = `SALE_${Date.now()}`;
      const saleData = {
        items: saleItems, subtotal, total, vat: vatAmount, paymentMethod,
        customerName: customerInfo.name || 'Walk-in Customer',
        customerPhone: customerInfo.phone || '',
        customerLocation: shopName,
        status: 'completed', createdAt: serverTimestamp(),
        saleId, totalProfit, shop: shopName,
      };
      await addDoc(collection(db, 'sales'), saleData);

      setProducts((prev) => prev.map((p) => {
        const item = cart.find((c) => c.id === p.id);
        if (!item) return p;
        const updatedVariants = p.variants.map((v, idx) =>
          idx === item.variantIndex
            ? { ...v, [item.stockField]: parseInt(v[item.stockField]) - item.quantity }
            : v
        );
        const totalStock = updatedVariants.reduce((s, v) => s + (parseInt(v[item.stockField]) || 0), 0);
        return { ...p, variants: updatedVariants, stock_quantity: totalStock };
      }));

      _sharedProductsCache = null;

      const saleForReceipt = { ...saleData, createdAt: new Date(), saleId };
      setLastSale(saleForReceipt);
      setCart([]);
      setCustomerInfo({ name: '', phone: '' });
      setPaymentMethod('cash');
      setSaleComplete(true);
      setShowReceipt(true);
      setCartOpen(false);
      setTimeout(() => setSaleComplete(false), 3000);

      historyLoadedRef.current = false;
      setHistoryLastDoc(null);
      if (activeTab === 'history') loadHistoryPage(true);
    } catch (err) {
      console.error('Sale error:', err);
      Alert.alert('Error', 'Failed to complete sale.');
    } finally {
      setProcessing(false);
    }
  };

  // ========== DELETE SALE ==========
  const deleteSale = (sale) => {
    if (userRole !== 'admin') return Alert.alert('Restricted', 'Only admins can delete sales.');
    Alert.alert('Delete Sale', 'Delete this sale?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            const batch = writeBatch(db);
            for (const item of sale.items) {
              const product = products.find((p) => p.id === item.id);
              if (!product) continue;
              const vi = item.variantIndex || 0;
              const variant = product.variants[vi];
              if (!variant) continue;
              const restoreField = sale.shop === 'Kilimani Store' ? 'kilimaniStock'
                : sale.shop === 'Imenti Store' ? 'imentiStock' : 'quantity';
              const newStock = (parseInt(variant[restoreField]) || 0) + item.quantity;
              const updated = product.variants.map((v, idx) =>
                idx === vi ? { ...v, [restoreField]: newStock } : v
              );
              batch.update(doc(db, 'products', product.id), { variants: updated });
            }
            await batch.commit();

            await addDoc(collection(db, 'deleted_sales'), {
              originalSaleId: sale.id,
              originalSaleData: {
                items: sale.items, subtotal: sale.subtotal, total: sale.total,
                vat: sale.vat, paymentMethod: sale.paymentMethod,
                customerName: sale.customerName, customerPhone: sale.customerPhone,
                customerLocation: sale.customerLocation, saleId: sale.saleId,
                totalProfit: sale.totalProfit,
                originalCreatedAt: sale.createdAt ? Timestamp.fromDate(new Date(sale.createdAt)) : serverTimestamp(),
              },
              originalCreatedAt: sale.createdAt ? Timestamp.fromDate(new Date(sale.createdAt)) : serverTimestamp(),
              deletionDate: serverTimestamp(), deletedBy: null,
              shop: sale.shop || shopName,
            });
            await deleteDoc(doc(db, 'sales', sale.id));

            setSalesHistory((prev) => prev.filter((s) => s.id !== sale.id));
            _sharedProductsCache = null;
            await fetchProductsPage(true);
            if (userRole === 'admin') {
              deletedLoadedRef.current = false;
              setDeletedLastDoc(null);
            }
            Alert.alert('Deleted', 'Sale deleted.');
          } catch (err) {
            console.error('Delete sale error:', err);
            Alert.alert('Error', 'Failed to delete sale.');
          }
        },
      },
    ]);
  };

  const permanentlyDeleteSale = (deletedSale) => {
    Alert.alert('Permanent Delete', 'This action cannot be undone. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await deleteDoc(doc(db, 'deleted_sales', deletedSale.id));
            setDeletedSales((prev) => prev.filter((d) => d.id !== deletedSale.id));
            setPermanentDeleteConfirm(null);
            Alert.alert('Deleted', 'Archived sale permanently removed.');
          } catch (err) {
            console.error('Permanent delete error:', err);
            Alert.alert('Error', 'Failed to delete.');
          }
        },
      },
    ]);
  };

  // ========== DELETE ALL ==========
  const deleteAllSales = async () => {
    if (deleteAllConfirmText !== 'DELETE ALL') return Alert.alert('Confirm', 'Type "DELETE ALL" to confirm.');
    setDeletingAll(true);
    try {
      let totalDeleted = 0;
      let continueLoop = true;
      while (continueLoop) {
        const snap = await getDocs(query(collection(db, 'sales'), limit(BATCH_DELETE_CHUNK)));
        if (snap.empty) {
          continueLoop = false;
          break;
        }
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        totalDeleted += snap.docs.length;
        if (snap.docs.length < BATCH_DELETE_CHUNK) continueLoop = false;
      }
      setSalesHistory([]);
      setFilteredHistory([]);
      setHistoryLastDoc(null);
      historyLoadedRef.current = false;
      setDeleteAllModal(false);
      setDeleteAllConfirmText('');
      Alert.alert('Success', `Deleted ${totalDeleted} sale records.`);
    } catch (err) {
      console.error(err);
      Alert.alert('Error', 'Failed to delete all sales.');
    } finally {
      setDeletingAll(false);
    }
  };

  // ========== TRANSFERS ==========
  const openTransferModal = (product = null) => {
    let defaultSource = '';
    if (userRole === 'admin' || userRole === 'warehouse') defaultSource = 'warehouse';
    else if (userRole === 'kilimani') defaultSource = 'kilimani';
    else if (userRole === 'imenti') defaultSource = 'imenti';
    setTransferForm({
      source: defaultSource, target: '',
      productId: product ? product.id : '',
      variantIndex: 0, quantity: 1,
    });
    setTransferModalOpen(true);
  };

  useEffect(() => {
    if (!transferModalOpen) return;
    const { source } = transferForm;
    if (!source) {
      setAvailableProducts([]);
      setAvailableVariants([]);
      return;
    }
    const field = source === 'warehouse' ? 'quantity'
      : source === 'kilimani' ? 'kilimaniStock' : 'imentiStock';
    const filtered = products.filter((p) =>
      p.variants.reduce((s, v) => s + (parseInt(v[field]) || 0), 0) > 0
    );
    setAvailableProducts(filtered);
    if (!filtered.some((p) => p.id === transferForm.productId)) {
      setTransferForm((prev) => ({ ...prev, productId: '', variantIndex: 0 }));
    }
  }, [transferForm.source, products, transferModalOpen]);

  useEffect(() => {
    if (!transferModalOpen) return;
    const { source, productId } = transferForm;
    if (!source || !productId) {
      setAvailableVariants([]);
      return;
    }
    const product = products.find((p) => p.id === productId);
    if (!product) return setAvailableVariants([]);
    const field = source === 'warehouse' ? 'quantity'
      : source === 'kilimani' ? 'kilimaniStock' : 'imentiStock';
    const withStock = product.variants
      .map((v, idx) => ({ ...v, idx }))
      .filter((v) => (parseInt(v[field]) || 0) > 0);
    setAvailableVariants(withStock);
    if (withStock.length > 0 && !withStock.some((v) => v.idx === transferForm.variantIndex)) {
      setTransferForm((prev) => ({ ...prev, variantIndex: withStock[0].idx }));
    }
  }, [transferForm.productId, transferForm.source, products, transferModalOpen]);

  const getTargetOptions = () => {
    const all = ['warehouse', 'kilimani', 'imenti'];
    if (!transferForm.source) return all;
    return all.filter((l) => l !== transferForm.source);
  };

  const handleTransferSubmit = async () => {
    const { source, target, productId, variantIndex, quantity } = transferForm;
    if (!source || !target || !productId || !quantity) return Alert.alert('Missing', 'Fill all fields.');
    if (source === target) return Alert.alert('Invalid', 'Source and target must differ.');
    if (quantity < 1) return Alert.alert('Invalid', 'Quantity must be ≥ 1.');

    const product = products.find((p) => p.id === productId);
    if (!product) return Alert.alert('Error', 'Product not found.');
    const variant = product.variants[variantIndex];
    if (!variant) return Alert.alert('Error', 'Variant not found.');

    const sourceField = source === 'warehouse' ? 'quantity'
      : source === 'kilimani' ? 'kilimaniStock' : 'imentiStock';
    const targetField = target === 'warehouse' ? 'quantity'
      : target === 'kilimani' ? 'kilimaniStock' : 'imentiStock';
    const sourceStock = parseInt(variant[sourceField]) || 0;
    if (sourceStock < quantity) return Alert.alert('Insufficient', `Available: ${sourceStock}`);

    setProcessing(true);
    try {
      const updated = product.variants.map((v, idx) => {
        if (idx !== variantIndex) return v;
        return {
          ...v,
          [sourceField]: (parseInt(v[sourceField]) || 0) - quantity,
          [targetField]: (parseInt(v[targetField]) || 0) + quantity,
        };
      });
      await updateDoc(doc(db, 'products', product.id), { variants: updated });

      await addDoc(collection(db, 'transfers'), {
        productId: product.id, productTitle: product.title,
        productNo: product.productNo || '',
        variantSize: variant.size || '', variantColor: variant.color || '',
        from: source, to: target, quantity,
        timestamp: serverTimestamp(), transferredBy: userRole || 'user',
      });

      setProducts((prev) => prev.map((p) =>
        p.id === product.id ? { ...p, variants: updated } : p
      ));
      _sharedProductsCache = null;

      transfersLoadedRef.current = false;
      setTransfersLastDoc(null);
      if (activeTab === 'transfers') loadTransfersPage(true);

      setTransferModalOpen(false);
      Alert.alert('Success', `Transferred ${quantity} unit(s) of ${product.title}.`);
    } catch (err) {
      console.error('Transfer error:', err);
      Alert.alert('Error', 'Failed to complete transfer.');
    } finally {
      setProcessing(false);
    }
  };

  // ========== RECEIPT PRINTING ==========
  const companyInfo = {
    name: 'Trendy Designer Wear',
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

  const buildReceiptHtml = (sale, logoUrl, qrDataUrl, format) => {
    const dateObj = sale.createdAt?.toDate ? sale.createdAt.toDate() : new Date(sale.createdAt);
    const formattedDate = dateObj.toLocaleString('en-KE');
    const qrHtml = qrDataUrl
      ? `<img src="${qrDataUrl}" style="width:100px;height:100px;border:1px solid #ccc;padding:4px;background:#fff;" />`
      : `<div style="font-size:10px;">QR Ref: ${sale.saleId}</div>`;

    const itemRows = (sale.items || []).map((item) => `
      <tr>
        <td>${item.title}${item.negotiated ? ' (Negotiated)' : ''}</td>
        <td>${item.size || ''}${item.color ? '/' + item.color : ''}</td>
        <td>${item.quantity}</td>
        <td>KSh ${item.price}</td>
        <td>KSh ${(item.price * item.quantity).toFixed(2)}</td>
      </tr>`).join('');

    if (format === 'pos') {
      return `
        <!DOCTYPE html><html><head><meta charset="utf-8" />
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
          <p>Tel: ${companyInfo.phone} | ${companyInfo.email}</p>
        </div>
        <hr />
        <div class="details">
          <p><strong>RECEIPT</strong></p>
          <p>Receipt No: ${sale.saleId}</p>
          <p>Date: ${formattedDate}</p>
          <p>Customer: ${sale.customerName}</p>
          <p>Phone: ${sale.customerPhone || '-'}</p>
          <p>Location: ${sale.customerLocation}</p>
          <p>Payment: ${sale.paymentMethod}</p>
        </div>
        <hr />
        <table><thead><tr><th>Item</th><th>Size/Color</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
        <tbody>${itemRows}</tbody></table>
        <hr />
        <div class="totals">
          <p>Subtotal: KSh ${sale.subtotal.toFixed(2)}</p>
          <p>VAT (16%): KSh ${sale.vat.toFixed(2)}</p>
          <p><strong>Total: KSh ${sale.total.toFixed(2)}</strong></p>
        </div>
        <div class="qr"><p>Scan QR for reference</p>${qrHtml}</div>
        <div class="footer"><p>Thank you for shopping with us!</p><p>${companyInfo.phone}</p></div>
        </body></html>`;
    }

    return `
      <!DOCTYPE html><html><head><meta charset="utf-8" />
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
      <p><strong>Receipt No:</strong> ${sale.saleId}</p>
      <p><strong>Date:</strong> ${formattedDate}</p>
      <p><strong>Customer:</strong> ${sale.customerName} (${sale.customerPhone || '-'})</p>
      <p><strong>Location:</strong> ${sale.customerLocation}</p>
      <p><strong>Payment:</strong> ${sale.paymentMethod}</p>
      <table><thead><tr><th>Item</th><th>Size/Color</th><th>Qty</th><th>Unit Price</th><th>Total</th></tr></thead>
      <tbody>${itemRows}</tbody></table>
      <div class="totals">
        <p>Subtotal: KSh ${sale.subtotal.toFixed(2)}</p>
        <p>VAT (16%): KSh ${sale.vat.toFixed(2)}</p>
        <p><strong>Total: KSh ${sale.total.toFixed(2)}</strong></p>
      </div>
      <div class="qr"><p>Scan QR for reference</p>${qrHtml}</div>
      <div class="footer"><p>Thank you!</p><p>${companyInfo.phone} | ${companyInfo.email}</p></div>
      </body></html>`;
  };

  const printReceipt = async (sale, format) => {
    try {
      setPendingSaleForQR(sale);
      await new Promise((r) => setTimeout(r, 120));
      const [logoUrl, qrDataUrl] = await Promise.all([
        fetchLogoAsBase64(companyInfo.logo),
        getQRDataUrl(),
      ]);
      const html = buildReceiptHtml(sale, logoUrl, qrDataUrl, format);
      await Print.printAsync({ html });
    } catch (err) {
      console.error('Print error:', err);
      Alert.alert('Print failed', String(err?.message || err));
    } finally {
      setPendingSaleForQR(null);
    }
  };

  // ========== EXPORT ==========
  const exportToExcel = () => {
    if (filteredHistory.length === 0) return Alert.alert('No data', 'No sales data to export.');
    const headers = [
      'Date', 'Receipt No', 'Customer Name', 'Phone', 'Location',
      'Payment Method', 'Products', 'Items Count',
      'Subtotal', 'VAT', 'Total', 'Profit', 'Shop',
    ];
    const rows = filteredHistory.map((sale) => {
      const itemsCount = sale.items?.reduce((s, i) => s + i.quantity, 0) || 0;
      const productsList = sale.items?.map((i) => `${i.title}${i.size ? ' (' + i.size + ')' : ''} x${i.quantity}`).join('; ') || '';
      return [
        new Date(sale.createdAt).toLocaleDateString('en-KE'),
        sale.saleId || '', sale.customerName || '', sale.customerPhone || '',
        sale.customerLocation || '', sale.paymentMethod || '', productsList,
        itemsCount, (sale.subtotal || 0).toFixed(2), (sale.vat || 0).toFixed(2),
        (sale.total || 0).toFixed(2), (sale.totalProfit || 0).toFixed(2),
        sale.shop || '',
      ];
    });
    exportToCSV(headers, rows, `sales_export_${new Date().toISOString().slice(0, 19).replace(/[:.]/g, '-')}.csv`);
  };

  // ========== REFRESH ==========
  const onRefresh = async () => {
    setRefreshing(true);
    _sharedProductsCache = null;
    try {
      if (activeTab === 'pos') {
        await fetchProductsPage(true);
      } else if (activeTab === 'history') {
        setHistoryLastDoc(null);
        await loadHistoryPage(true);
      } else if (activeTab === 'transfers') {
        setTransfersLastDoc(null);
        await loadTransfersPage(true);
      } else if (activeTab === 'deleted') {
        setDeletedLastDoc(null);
        await loadDeletedPage(true);
      }
    } finally {
      setRefreshing(false);
    }
  };

  // ========== LOADING GATES ==========
  if (roleLoading) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <LinearGradient colors={['#059669', '#0d9488']} style={styles.loadingSpinner}>
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Checking access…</Text>
          <Text style={styles.loadingSubtext}>Verifying your account role</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (loadingError) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <Feather name="alert-triangle" size={48} color="#dc2626" />
          <Text style={[styles.loadingText, { marginTop: 12 }]}>Could not load data</Text>
          <Text style={styles.loadingSubtext}>{loadingError}</Text>
          <TouchableOpacity
            style={[styles.primaryBtn, { marginTop: 20, paddingHorizontal: 32 }]}
            onPress={() => {
              setLoadingError(null);
              fetchedForUidRef.current = null;
              _sharedProductsCache = null;
              fetchProductsPage(true);
            }}
          >
            <Feather name="refresh-cw" size={18} color="#fff" />
            <Text style={styles.primaryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <LinearGradient colors={['#059669', '#0d9488']} style={styles.loadingSpinner}>
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Loading products…</Text>
          <Text style={styles.loadingSubtext}>
            {loadingProgress.loaded > 0
              ? `Loaded ${loadingProgress.loaded} products`
              : 'Fetching first page (100 products)'}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  // ========== RENDER ==========
  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <LinearGradient
        colors={['#059669', '#0d9488']}
        style={styles.headerBanner}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={styles.shopIcon}>
            <Feather name="home" size={18} color="#059669" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shopLabel}>Current Shop</Text>
            <Text style={styles.shopName}>{shopName}</Text>
          </View>
          {userRole === 'admin' && <Pill label="Admin View" color="#fff" />}
        </View>
      </LinearGradient>

      <View style={styles.tabsWrapper}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsScroll}>
          {[
            { id: 'pos', label: 'POS', icon: 'shopping-cart' },
            { id: 'history', label: 'History', icon: 'clock' },
            { id: 'transfers', label: 'Transfers', icon: 'repeat' },
            ...(userRole === 'admin' ? [{ id: 'deleted', label: 'Deleted', icon: 'archive' }] : []),
          ].map((t) => {
            const active = activeTab === t.id;
            const isDel = t.id === 'deleted';
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                style={[styles.tabBtn, active && { backgroundColor: isDel ? '#fee2e2' : '#d1fae5' }]}
              >
                <Feather name={t.icon} size={14} color={active ? (isDel ? '#dc2626' : '#059669') : '#64748b'} />
                <Text style={[styles.tabLabel, active && { color: isDel ? '#dc2626' : '#059669' }]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#059669']} />}
        keyboardShouldPersistTaps="handled"
      >
        {/* POS TAB */}
        {activeTab === 'pos' && (
          <>
            <View style={styles.posHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>Product Catalog</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                  <Text style={styles.mutedText}>{filteredProducts.length} products</Text>
                  <View style={styles.stockChip}>
                    <Feather name="package" size={12} color="#059669" />
                    <Text style={styles.stockChipText}>Total: {totalStockDisplay}</Text>
                  </View>
                  {hasMoreProducts && (
                    <View style={[styles.stockChip, { backgroundColor: '#fef3c7' }]}>
                      <Feather name="download-cloud" size={12} color="#b45309" />
                      <Text style={[styles.stockChipText, { color: '#b45309' }]}>More available</Text>
                    </View>
                  )}
                </View>
              </View>
              <TouchableOpacity onPress={() => setCartOpen(true)} style={styles.cartBtn}>
                <Feather name="shopping-cart" size={20} color="#fff" />
                {totalItems > 0 && (
                  <View style={styles.cartBadge}>
                    <Text style={styles.cartBadgeText}>{totalItems}</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>

            <View style={styles.searchRow}>
              <View style={styles.searchBox}>
                <Feather name="search" size={16} color="#94a3b8" />
                <TextInput
                  style={styles.searchInput}
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search name, code, category or barcode..."
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                />
                {search.length > 0 && (
                  <TouchableOpacity onPress={() => setSearch('')}>
                    <Feather name="x-circle" size={16} color="#94a3b8" />
                  </TouchableOpacity>
                )}
              </View>
              <TouchableOpacity
                style={[styles.iconBtn, { backgroundColor: '#d1fae5' }]}
                onPress={() => { setScanModalOpen(true); setScanBuffer(''); }}
              >
                <Feather name="maximize" size={16} color="#059669" />
              </TouchableOpacity>
            </View>

            {availableCategories.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryChipsScroll}>
                <TouchableOpacity
                  style={[styles.chip, selectedCategory === 'all' && styles.chipActive]}
                  onPress={() => setSelectedCategory('all')}
                  activeOpacity={0.75}
                >
                  <Feather name="grid" size={12} color={selectedCategory === 'all' ? '#059669' : '#475569'} />
                  <Text style={[styles.chipText, selectedCategory === 'all' && styles.chipTextActive]}>
                    All ({categoryCounts.all || 0})
                  </Text>
                </TouchableOpacity>

                {availableCategories.map((cat) => {
                  const active = selectedCategory === cat;
                  const count = categoryCounts[cat] || 0;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setSelectedCategory(cat)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                        {cat} ({count})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            <Text style={styles.scanHint}>
              Tap the scan icon to open scanner input — works with any Bluetooth/USB barcode scanner (HID mode).
            </Text>

            {filteredProducts.length === 0 ? (
              <EmptyState
                icon="package"
                message={search || selectedCategory !== 'all' ? 'No products match your filters' : 'No products in stock'}
              />
            ) : (
              <>
                <View style={styles.productsGrid}>
                  {visiblePosProducts.map((product) => {
                    const hasVariants = product.variants && product.variants.length > 0;
                    const discounted = getDiscountedPrice(product);
                    const hasDiscount = product.discount > 0;
                    const stockField = userRole === 'kilimani' ? 'kilimaniStock'
                      : userRole === 'imenti' ? 'imentiStock' : 'quantity';
                    const totalStock = product.variants.reduce(
                      (s, v) => s + (parseInt(v[stockField]) || 0), 0
                    );
                    return (
                      <View key={product.id} style={styles.productCard}>
                        <View style={styles.productImageWrap}>
                          <ProductImage
                            uri={product.image}
                            style={styles.productImage}
                            fallbackIcon="image"
                          />
                          {hasDiscount && (
                            <View style={styles.discountBadge}>
                              <Text style={styles.discountBadgeText}>-{product.discount}%</Text>
                            </View>
                          )}
                          {hasVariants && (
                            <View style={styles.variantBadge}>
                              <Feather name="layers" size={10} color="#fff" />
                              <Text style={styles.variantBadgeText}>{product.variants.length}</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.productTitle} numberOfLines={2}>{product.title}</Text>
                        {product.category ? (
                          <Text style={styles.productCategory} numberOfLines={1}>{product.category}</Text>
                        ) : null}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                          <View>
                            {hasDiscount ? (
                              <>
                                <Text style={styles.productPrice}>{formatCurrency(discounted)}</Text>
                                <Text style={styles.strikePrice}>{formatCurrency(product.price)}</Text>
                              </>
                            ) : (
                              <Text style={styles.productPrice}>{formatCurrency(product.price)}</Text>
                            )}
                          </View>
                          <Text style={styles.productStock}>Stock: {totalStock}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 4, marginTop: 8 }}>
                          <TouchableOpacity
                            style={styles.addBtn}
                            onPress={() => {
                              setSelectedProductForVariant(product);
                              const firstInStock = product.variants.findIndex((v) => parseInt(v[stockField]) > 0);
                              setSelectedVariantIndex(firstInStock >= 0 ? firstInStock : 0);
                              setVariantQuantity(1);
                              setVariantModalOpen(true);
                            }}
                          >
                            <Feather name="plus" size={12} color="#fff" />
                            <Text style={styles.addBtnText}>Add</Text>
                          </TouchableOpacity>
                          <TouchableOpacity style={styles.transferMiniBtn} onPress={() => openTransferModal(product)}>
                            <Feather name="repeat" size={12} color="#fff" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>

                {hasMorePos && (
                  <TouchableOpacity
                    style={styles.loadMoreBtn}
                    onPress={handleLoadMorePos}
                    disabled={loadingMoreProducts}
                  >
                    {loadingMoreProducts ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <Feather name="plus" size={16} color="#fff" />
                        <Text style={styles.loadMoreText}>
                          {hasMoreProducts
                            ? 'Load more products'
                            : `Show more (${filteredProducts.length - posVisibleCount} remaining)`}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}
              </>
            )}
          </>
        )}

        {/* HISTORY TAB */}
        {activeTab === 'history' && (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Sales History</Text>
              <TouchableOpacity style={[styles.smallBtn, { backgroundColor: '#16a34a' }]} onPress={exportToExcel}>
                <Feather name="download" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>CSV</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.mutedText}>
              Showing last {HISTORY_DEFAULT_DAYS} days (paginated)
            </Text>

            {userRole === 'admin' && (
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: '#dc2626', alignSelf: 'flex-start', marginTop: 8, marginBottom: 12 }]}
                onPress={() => setDeleteAllModal(true)}
              >
                <Feather name="alert-triangle" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>Delete All Sales</Text>
              </TouchableOpacity>
            )}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 12 }}>
              {HISTORY_FILTERS.map((f) => {
                const active = historyFilter === f;
                return (
                  <TouchableOpacity
                    key={f}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setHistoryFilter(f)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.toUpperCase()}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {loadingHistory && salesHistory.length === 0 ? (
              <ActivityIndicator style={{ marginTop: 40 }} color="#059669" />
            ) : filteredHistory.length === 0 ? (
              <EmptyState icon="file-text" message="No sales records for selected period" />
            ) : (
              <>
                <View style={{ gap: 10 }}>
                  {paginatedHistory.map((sale) => {
                    const profit = sale.totalProfit || 0;
                    const itemsCount = sale.items?.reduce((s, i) => s + i.quantity, 0) || 0;
                    return (
                      <Card key={sale.id}>
                        <View style={styles.row}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.itemTitle} numberOfLines={1}>{sale.customerName || 'Walk-in'}</Text>
                            <Text style={styles.metaText}>{new Date(sale.createdAt).toLocaleString()}</Text>
                            <Text style={styles.receiptIdText}>#{sale.saleId}</Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={[styles.amount, { color: '#059669' }]}>{formatCurrency(sale.total)}</Text>
                            <Text style={[styles.metaText, { color: profit >= 0 ? '#16a34a' : '#dc2626' }]}>
                              Profit: {formatCurrency(profit)}
                            </Text>
                          </View>
                        </View>
                        <View style={[styles.row, { marginTop: 8 }]}>
                          <Pill label={sale.paymentMethod?.toUpperCase() || 'N/A'} color="#6366f1" />
                          <Text style={styles.metaText}>{itemsCount} items · {sale.shop || '-'}</Text>
                        </View>
                        <View style={[styles.row, { marginTop: 10, gap: 8 }]}>
                          <TouchableOpacity
                            style={[styles.actionBtnWide, { backgroundColor: '#dbeafe' }]}
                            onPress={() => { setReprintSale(sale); setShowReprintModal(true); }}
                          >
                            <Feather name="printer" size={14} color="#2563eb" />
                            <Text style={[styles.actionBtnWideText, { color: '#2563eb' }]}>Reprint</Text>
                          </TouchableOpacity>
                          {userRole === 'admin' && (
                            <TouchableOpacity
                              style={[styles.actionBtnWide, { backgroundColor: '#fee2e2' }]}
                              onPress={() => deleteSale(sale)}
                            >
                              <Feather name="trash-2" size={14} color="#dc2626" />
                              <Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>Delete</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </Card>
                    );
                  })}
                </View>

                {hasMoreHistory && (
                  <TouchableOpacity
                    style={[styles.loadMoreBtn, { marginTop: 14 }]}
                    onPress={() => loadHistoryPage(false)}
                    disabled={loadingHistory}
                  >
                    {loadingHistory ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <Feather name="download" size={16} color="#fff" />
                        <Text style={styles.loadMoreText}>Load more</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {totalPages > 1 && (
                  <View style={styles.pagination}>
                    <TouchableOpacity
                      onPress={() => setHistoryCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={historyCurrentPage === 1}
                      style={[styles.paginationBtn, historyCurrentPage === 1 && { opacity: 0.4 }]}
                    >
                      <Feather name="chevron-left" size={18} color="#475569" />
                    </TouchableOpacity>
                    <Text style={styles.paginationText}>Page {historyCurrentPage} of {totalPages}</Text>
                    <TouchableOpacity
                      onPress={() => setHistoryCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={historyCurrentPage === totalPages}
                      style={[styles.paginationBtn, historyCurrentPage === totalPages && { opacity: 0.4 }]}
                    >
                      <Feather name="chevron-right" size={18} color="#475569" />
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </>
        )}

        {/* TRANSFERS TAB */}
        {activeTab === 'transfers' && (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Stock Transfers</Text>
              <TouchableOpacity style={styles.smallBtn} onPress={() => openTransferModal()}>
                <Feather name="refresh-cw" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>New</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.mutedText}>
              Showing last {TRANSFERS_DEFAULT_DAYS} days (paginated)
            </Text>

            {loadingTransfers && transferHistory.length === 0 ? (
              <ActivityIndicator style={{ marginTop: 40 }} color="#059669" />
            ) : transferHistory.length === 0 ? (
              <EmptyState icon="repeat" message="No transfer records found" />
            ) : (
              <>
                <View style={{ gap: 10 }}>
                  {paginatedTransfers.map((t) => (
                    <Card key={t.id}>
                      <View style={styles.row}>
                        <Text style={styles.itemTitle} numberOfLines={1}>{t.productTitle}</Text>
                        <Text style={[styles.amount, { color: '#059669' }]}>×{t.quantity}</Text>
                      </View>
                      <Text style={styles.metaText}>
                        {t.variantSize || 'N/A'}{t.variantColor ? '/' + t.variantColor : ''}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                        <Pill label={t.from?.toUpperCase() || '-'} color="#2563eb" />
                        <Feather name="arrow-right" size={12} color="#94a3b8" />
                        <Pill label={t.to?.toUpperCase() || '-'} color="#059669" />
                      </View>
                      <Text style={styles.metaText}>
                        {t.timestamp ? new Date(t.timestamp).toLocaleString() : '-'} · by {t.transferredBy || 'system'}
                      </Text>
                    </Card>
                  ))}
                </View>

                {hasMoreTransfers && (
                  <TouchableOpacity
                    style={[styles.loadMoreBtn, { marginTop: 14 }]}
                    onPress={() => loadTransfersPage(false)}
                    disabled={loadingTransfers}
                  >
                    {loadingTransfers ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <Feather name="download" size={16} color="#fff" />
                        <Text style={styles.loadMoreText}>Load more</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {transferTotalPages > 1 && (
                  <View style={styles.pagination}>
                    <TouchableOpacity
                      onPress={() => setTransferCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={transferCurrentPage === 1}
                      style={[styles.paginationBtn, transferCurrentPage === 1 && { opacity: 0.4 }]}
                    >
                      <Feather name="chevron-left" size={18} color="#475569" />
                    </TouchableOpacity>
                    <Text style={styles.paginationText}>Page {transferCurrentPage} of {transferTotalPages}</Text>
                    <TouchableOpacity
                      onPress={() => setTransferCurrentPage((p) => Math.min(transferTotalPages, p + 1))}
                      disabled={transferCurrentPage === transferTotalPages}
                      style={[styles.paginationBtn, transferCurrentPage === transferTotalPages && { opacity: 0.4 }]}
                    >
                      <Feather name="chevron-right" size={18} color="#475569" />
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </>
        )}

        {/* DELETED TAB */}
        {activeTab === 'deleted' && userRole === 'admin' && (
          <>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: '#dc2626' }]}>Deleted Sales Archive</Text>
            </View>
            <Text style={styles.mutedText}>
              Showing last {DELETED_DEFAULT_DAYS} days (paginated)
            </Text>

            {loadingDeleted && deletedSales.length === 0 ? (
              <ActivityIndicator style={{ marginTop: 40 }} color="#dc2626" />
            ) : paginatedDeleted.length === 0 ? (
              <EmptyState icon="archive" message="No deleted sales records" />
            ) : (
              <>
                <View style={{ gap: 10 }}>
                  {paginatedDeleted.map((d) => (
                    <Card key={d.id}>
                      <View style={styles.row}>
                        <Text style={styles.itemTitle} numberOfLines={1}>{d.originalSaleData?.customerName || '-'}</Text>
                        <Text style={[styles.amount, { color: '#dc2626' }]}>
                          {formatCurrency(d.originalSaleData?.total || 0)}
                        </Text>
                      </View>
                      <Text style={styles.metaText}>
                        Original: {d.originalCreatedAt ? new Date(d.originalCreatedAt).toLocaleDateString() : '-'}
                      </Text>
                      <Text style={styles.metaText}>
                        Deleted: {d.deletionDate ? new Date(d.deletionDate).toLocaleString() : '-'}
                      </Text>
                      <Text style={styles.receiptIdText}>#{d.originalSaleData?.saleId || d.originalSaleId}</Text>
                      <View style={{ marginTop: 10 }}>
                        <TouchableOpacity
                          style={[styles.actionBtnWide, { backgroundColor: '#fee2e2', alignSelf: 'flex-start' }]}
                          onPress={() => setPermanentDeleteConfirm(d)}
                        >
                          <Feather name="trash-2" size={14} color="#dc2626" />
                          <Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>Permanent Delete</Text>
                        </TouchableOpacity>
                      </View>
                    </Card>
                  ))}
                </View>

                {hasMoreDeleted && (
                  <TouchableOpacity
                    style={[styles.loadMoreBtn, { marginTop: 14 }]}
                    onPress={() => loadDeletedPage(false)}
                    disabled={loadingDeleted}
                  >
                    {loadingDeleted ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <Feather name="download" size={16} color="#fff" />
                        <Text style={styles.loadMoreText}>Load more</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {deletedTotalPages > 1 && (
                  <View style={styles.pagination}>
                    <TouchableOpacity
                      onPress={() => setDeletedCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={deletedCurrentPage === 1}
                      style={[styles.paginationBtn, deletedCurrentPage === 1 && { opacity: 0.4 }]}
                    >
                      <Feather name="chevron-left" size={18} color="#475569" />
                    </TouchableOpacity>
                    <Text style={styles.paginationText}>Page {deletedCurrentPage} of {deletedTotalPages}</Text>
                    <TouchableOpacity
                      onPress={() => setDeletedCurrentPage((p) => Math.min(deletedTotalPages, p + 1))}
                      disabled={deletedCurrentPage === deletedTotalPages}
                      style={[styles.paginationBtn, deletedCurrentPage === deletedTotalPages && { opacity: 0.4 }]}
                    >
                      <Feather name="chevron-right" size={18} color="#475569" />
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>

      {/* Hidden QR */}
      {pendingSaleForQR && (
        <View style={{ height: 0, overflow: 'hidden' }}>
          <QRCode value={pendingSaleForQR.saleId || 'SALE'} size={120} getRef={(c) => { qrRef.current = c; }} />
        </View>
      )}

      {/* VARIANT MODAL */}
      <SheetModal
        visible={variantModalOpen && !!selectedProductForVariant}
        onClose={() => setVariantModalOpen(false)}
        title="Select Variant"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={() => setVariantModalOpen(false)} style={[styles.ghostBtn, { flex: 1 }]}>
              <Text style={styles.ghostBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                const variant = selectedProductForVariant.variants[selectedVariantIndex];
                const stockField = userRole === 'kilimani' ? 'kilimaniStock'
                  : userRole === 'imenti' ? 'imentiStock' : 'quantity';
                const available = parseInt(variant[stockField]) || 0;
                if (available <= 0) return Alert.alert('Out of stock', 'This variant is out of stock.');
                if (variantQuantity > available) return Alert.alert('Stock limit', `Only ${available} in stock.`);
                addVariantToCart(selectedProductForVariant, selectedVariantIndex, variantQuantity);
              }}
              style={[styles.primaryBtn, { flex: 1 }]}
            >
              <Text style={styles.primaryBtnText}>Add to Cart</Text>
            </TouchableOpacity>
          </View>
        }
      >
        {selectedProductForVariant && (
          <>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
              <ProductImage
                uri={selectedProductForVariant.image}
                style={styles.modalProductImg}
                fallbackIcon="image"
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.modalProductTitle}>{selectedProductForVariant.title}</Text>
                <Text style={styles.metaText}>Choose size/color and quantity</Text>
              </View>
            </View>

            <Text style={styles.fieldLabel}>Variant</Text>
            <View style={{ gap: 6, marginBottom: 12 }}>
              {selectedProductForVariant.variants.map((v, idx) => {
                const stockField = userRole === 'kilimani' ? 'kilimaniStock'
                  : userRole === 'imenti' ? 'imentiStock' : 'quantity';
                const available = parseInt(v[stockField]) || 0;
                const active = selectedVariantIndex === idx;
                return (
                  <TouchableOpacity
                    key={idx}
                    disabled={available <= 0}
                    onPress={() => setSelectedVariantIndex(idx)}
                    style={[styles.variantOption, active && styles.variantOptionActive, available <= 0 && { opacity: 0.4 }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '600', color: active ? '#059669' : '#1e293b' }}>
                        {v.size || 'No size'}{v.color ? ` / ${v.color}` : ''}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#64748b' }}>
                        Stock: {available} {available <= 0 ? '(Out of Stock)' : ''}
                      </Text>
                    </View>
                    {active && <Feather name="check-circle" size={18} color="#059669" />}
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>Quantity</Text>
            <View style={styles.qtyStepper}>
              <TouchableOpacity onPress={() => setVariantQuantity((q) => Math.max(1, q - 1))} style={styles.qtyBtn}>
                <Feather name="minus" size={16} color="#334155" />
              </TouchableOpacity>
              <TextInput
                style={styles.qtyInput}
                value={String(variantQuantity)}
                onChangeText={(t) => setVariantQuantity(Math.max(1, parseInt(t) || 1))}
                keyboardType="numeric"
                textAlign="center"
              />
              <TouchableOpacity onPress={() => setVariantQuantity((q) => q + 1)} style={styles.qtyBtn}>
                <Feather name="plus" size={16} color="#334155" />
              </TouchableOpacity>
            </View>
          </>
        )}
      </SheetModal>

      {/* BARGAIN MODAL */}
      <SheetModal
        visible={bargainModalOpen && !!bargainItem}
        onClose={() => setBargainModalOpen(false)}
        title="Negotiate Price"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={() => setBargainModalOpen(false)} style={[styles.ghostBtn, { flex: 1 }]}>
              <Text style={styles.ghostBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={applyBargain} style={[styles.primaryBtn, { flex: 1 }]}>
              <Text style={styles.primaryBtnText}>Apply</Text>
            </TouchableOpacity>
          </View>
        }
      >
        {bargainItem && (
          <>
            <Text style={styles.modalProductTitle}>{bargainItem.title}</Text>
            <Text style={styles.metaText}>{bargainItem.size || ''} {bargainItem.color ? '/' + bargainItem.color : ''}</Text>
            <View style={styles.infoBox}>
              <Text style={styles.infoLabel}>Current unit price</Text>
              <Text style={styles.infoValue}>{formatCurrency(bargainItem.priceAtSale)}</Text>
              <Text style={styles.infoLabel}>Cost price</Text>
              <Text style={styles.infoValue}>{formatCurrency(bargainItem.costPriceAtSale)}</Text>
              <Text style={styles.infoLabel}>Quantity</Text>
              <Text style={styles.infoValue}>{bargainItem.quantity}</Text>
            </View>
            <Field label="New Unit Price (KSh)" value={bargainPrice} onChangeText={setBargainPrice} keyboardType="numeric" />
          </>
        )}
      </SheetModal>

      {/* SCAN MODAL */}
      <SheetModal
        visible={scanModalOpen}
        onClose={() => { setScanModalOpen(false); setScanBuffer(''); }}
        title="Scan Barcode"
        footer={
          <TouchableOpacity onPress={() => setScanModalOpen(false)} style={styles.ghostBtn}>
            <Text style={styles.ghostBtnText}>Close</Text>
          </TouchableOpacity>
        }
      >
        <Text style={styles.metaText}>
          Scan with your Bluetooth/USB barcode scanner (HID mode) — the code will appear below and be submitted on Enter.
        </Text>
        <TextInput
          ref={scanInputRef}
          style={[styles.input, { fontSize: 16, textAlign: 'center', letterSpacing: 2, marginTop: 12 }]}
          value={scanBuffer}
          onChangeText={setScanBuffer}
          placeholder="Waiting for scan…"
          placeholderTextColor="#94a3b8"
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => {
            if (scanBuffer.trim()) {
              handleBarcodeScan(scanBuffer.trim());
              setScanBuffer('');
            }
          }}
        />
        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 16 }]}
          onPress={() => {
            if (scanBuffer.trim()) {
              handleBarcodeScan(scanBuffer.trim());
              setScanBuffer('');
            }
          }}
        >
          <Text style={styles.primaryBtnText}>Add Product</Text>
        </TouchableOpacity>
      </SheetModal>

      {/* CART MODAL */}
      <SheetModal
        visible={cartOpen}
        onClose={() => setCartOpen(false)}
        title={`Cart (${totalItems} items)`}
        maxHeight="95%"
        footer={
          cart.length > 0 ? (
            <TouchableOpacity
              onPress={completeSale}
              disabled={processing}
              style={[styles.primaryBtn, { backgroundColor: '#059669' }]}
            >
              {processing ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Feather name="check-circle" size={18} color="#fff" />
                  <Text style={styles.primaryBtnText}>Complete Sale</Text>
                </View>
              )}
            </TouchableOpacity>
          ) : null
        }
      >
        {cart.length === 0 ? (
          <EmptyState icon="shopping-cart" message="Cart is empty. Add products to continue." />
        ) : (
          <>
            {cart.map((item, idx) => {
              const eff = item.negotiatedPrice !== null ? item.negotiatedPrice : item.priceAtSale;
              const profit = eff - (item.costPriceAtSale || 0);
              const variantLabel = item.size || item.color
                ? `${item.size || ''} ${item.color ? '/' + item.color : ''}` : '';
              return (
                <View key={idx} style={styles.cartItem}>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <ProductImage uri={item.image} style={styles.cartItemImg} fallbackIcon="image" />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                      {variantLabel ? <Text style={styles.metaText}>{variantLabel}</Text> : null}
                      {item.negotiatedPrice !== null ? (
                        <>
                          <Text style={[styles.amount, { color: '#059669' }]}>{formatCurrency(eff)}</Text>
                          <Text style={styles.strikePrice}>{formatCurrency(item.priceAtSale)}</Text>
                          <Pill label="Negotiated" color="#2563eb" />
                        </>
                      ) : (
                        <Text style={styles.amount}>{formatCurrency(eff)}</Text>
                      )}
                      <Text style={[styles.metaText, { color: profit >= 0 ? '#16a34a' : '#dc2626' }]}>
                        Profit/item: {formatCurrency(profit)}
                      </Text>
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <TouchableOpacity onPress={() => updateQuantity(item.id, item.variantIndex, -1)} style={styles.qtyBtn}>
                      <Feather name="minus" size={14} color="#334155" />
                    </TouchableOpacity>
                    <Text style={styles.qtyDisplay}>{item.quantity}</Text>
                    <TouchableOpacity onPress={() => updateQuantity(item.id, item.variantIndex, 1)} style={styles.qtyBtn}>
                      <Feather name="plus" size={14} color="#334155" />
                    </TouchableOpacity>
                    <View style={{ flex: 1 }} />
                    <TouchableOpacity
                      style={[styles.actionBtnWide, { backgroundColor: '#dbeafe' }]}
                      onPress={() => openBargainModal(item)}
                    >
                      <Feather name="edit-3" size={12} color="#2563eb" />
                      <Text style={[styles.actionBtnWideText, { color: '#2563eb' }]}>Bargain</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => removeFromCart(item.id, item.variantIndex)} style={styles.removeBtn}>
                      <Feather name="trash-2" size={14} color="#dc2626" />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}

            <Text style={styles.fieldLabel}>Customer Name</Text>
            <TextInput
              style={styles.input}
              value={customerInfo.name}
              onChangeText={(v) => setCustomerInfo({ ...customerInfo, name: v })}
              placeholder="Walk-in Customer"
              placeholderTextColor="#94a3b8"
            />

            <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Phone Number</Text>
            <TextInput
              style={styles.input}
              value={customerInfo.phone}
              onChangeText={(v) => setCustomerInfo({ ...customerInfo, phone: v })}
              placeholder="Optional"
              placeholderTextColor="#94a3b8"
              keyboardType="phone-pad"
            />

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
              <Feather name="map-pin" size={14} color="#64748b" />
              <Text style={styles.metaText}>Location: <Text style={{ fontWeight: '700', color: '#1e293b' }}>{shopName}</Text></Text>
            </View>

            <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Payment Method</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {PAY_METHODS.map((m) => {
                const active = paymentMethod === m;
                const icon = m === 'cash' ? 'credit-card' : m === 'mpesa' ? 'smartphone' : 'briefcase';
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setPaymentMethod(m)}
                    style={[styles.payBtn, active && { backgroundColor: '#059669' }]}
                  >
                    <Feather name={icon} size={14} color={active ? '#fff' : '#475569'} />
                    <Text style={[styles.payBtnText, active && { color: '#fff' }]}>
                      {m.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.totalsBox}>
              <View style={styles.totalsRow}>
                <Text style={styles.totalsLabel}>Subtotal</Text>
                <Text style={styles.totalsValue}>{formatCurrency(subtotal)}</Text>
              </View>
              <View style={styles.totalsRow}>
                <Text style={styles.totalsLabel}>VAT (16%)</Text>
                <Text style={styles.totalsValue}>{formatCurrency(vatAmount)}</Text>
              </View>
              <View style={[styles.totalsRow, { borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 8, marginTop: 4 }]}>
                <Text style={[styles.totalsLabel, { fontSize: 16, fontWeight: '800' }]}>Total</Text>
                <Text style={[styles.totalsValue, { color: '#059669', fontSize: 16, fontWeight: '800' }]}>
                  {formatCurrency(total)}
                </Text>
              </View>
              <View style={styles.totalsRow}>
                <Text style={styles.totalsLabel}>Total Profit</Text>
                <Text style={[styles.totalsValue, { color: cartProfit >= 0 ? '#16a34a' : '#dc2626' }]}>
                  {formatCurrency(cartProfit)}
                </Text>
              </View>
            </View>
          </>
        )}
      </SheetModal>

      {/* TRANSFER MODAL */}
      <SheetModal
        visible={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        title="Transfer Stock"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={() => setTransferModalOpen(false)} style={[styles.ghostBtn, { flex: 1 }]}>
              <Text style={styles.ghostBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleTransferSubmit}
              disabled={processing}
              style={[styles.primaryBtn, { flex: 1, opacity: processing ? 0.7 : 1 }]}
            >
              {processing ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.primaryBtnText}>Transfer</Text>}
            </TouchableOpacity>
          </View>
        }
      >
        <SelectField
          label="Source"
          value={transferForm.source}
          onSelect={(v) => setTransferForm({ ...transferForm, source: v, target: '' })}
          options={[
            ...(userRole === 'admin' || userRole === 'warehouse' ? ['warehouse'] : []),
            ...(userRole === 'admin' || userRole === 'kilimani' ? ['kilimani'] : []),
            ...(userRole === 'admin' || userRole === 'imenti' ? ['imenti'] : []),
          ]}
        />
        <SelectField
          label="Target"
          value={transferForm.target}
          onSelect={(v) => setTransferForm({ ...transferForm, target: v })}
          options={getTargetOptions()}
        />
        <SelectField
          label="Product"
          value={products.find((p) => p.id === transferForm.productId)?.title || ''}
          onSelect={(v) => {
            const found = availableProducts.find((p) => p.title === v);
            if (found) setTransferForm({ ...transferForm, productId: found.id, variantIndex: 0 });
          }}
          options={availableProducts.map((p) => p.title)}
        />
        {transferForm.productId && availableVariants.length > 0 && (
          <SelectField
            label="Variant"
            value={
              availableVariants.find((v) => v.idx === transferForm.variantIndex)
                ? `${availableVariants.find((v) => v.idx === transferForm.variantIndex).size || 'No size'} ${availableVariants.find((v) => v.idx === transferForm.variantIndex).color ? '/' + availableVariants.find((v) => v.idx === transferForm.variantIndex).color : ''}`
                : ''
            }
            onSelect={(v) => {
              const found = availableVariants.find(
                (vv) => `${vv.size || 'No size'} ${vv.color ? '/' + vv.color : ''}` === v
              );
              if (found) setTransferForm({ ...transferForm, variantIndex: found.idx });
            }}
            options={availableVariants.map(
              (v) => `${v.size || 'No size'} ${v.color ? '/' + v.color : ''}`
            )}
          />
        )}
        <Field
          label="Quantity"
          value={String(transferForm.quantity)}
          onChangeText={(t) => setTransferForm({ ...transferForm, quantity: Math.max(1, parseInt(t) || 1) })}
          keyboardType="numeric"
        />
      </SheetModal>

      {/* DELETE ALL */}
      <Modal
        visible={deleteAllModal}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteAllModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmCard}>
            <Text style={[styles.confirmTitle, { color: '#dc2626' }]}>Delete All Sales</Text>
            <Text style={styles.confirmMessage}>
              This will permanently delete all sale records. Type "DELETE ALL" to confirm.
            </Text>
            <TextInput
              style={[styles.input, { marginBottom: 16 }]}
              value={deleteAllConfirmText}
              onChangeText={setDeleteAllConfirmText}
              placeholder="DELETE ALL"
              placeholderTextColor="#94a3b8"
              autoCapitalize="characters"
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => { setDeleteAllModal(false); setDeleteAllConfirmText(''); }}
                style={[styles.ghostBtn, { flex: 1 }]}
              >
                <Text style={styles.ghostBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={deleteAllSales}
                disabled={deletingAll || deleteAllConfirmText !== 'DELETE ALL'}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: '#dc2626', flex: 1, opacity: deletingAll || deleteAllConfirmText !== 'DELETE ALL' ? 0.5 : 1 },
                ]}
              >
                {deletingAll ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.primaryBtnText}>Confirm</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* PERMANENT DELETE */}
      <ConfirmModal
        visible={!!permanentDeleteConfirm}
        title="Permanent Delete"
        message={
          permanentDeleteConfirm
            ? `Delete archived sale ${permanentDeleteConfirm.originalSaleData?.saleId || ''}? This cannot be undone.`
            : ''
        }
        confirmText="Delete"
        color="#dc2626"
        onConfirm={() => permanentlyDeleteSale(permanentDeleteConfirm)}
        onCancel={() => setPermanentDeleteConfirm(null)}
      />

      {/* REPRINT */}
      <Modal
        visible={showReprintModal && !!reprintSale}
        transparent
        animationType="fade"
        onRequestClose={() => setShowReprintModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Reprint Receipt</Text>
            <Text style={styles.confirmMessage}>
              {reprintSale?.saleId}{'\n'}{reprintSale?.customerName}{'\n'}{formatCurrency(reprintSale?.total || 0)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => { printReceipt(reprintSale, 'pos'); setShowReprintModal(false); }}
                style={[styles.smallBtn, { flex: 1, backgroundColor: '#f97316', justifyContent: 'center' }]}
              >
                <Feather name="printer" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>POS</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { printReceipt(reprintSale, 'a4'); setShowReprintModal(false); }}
                style={[styles.smallBtn, { flex: 1, backgroundColor: '#2563eb', justifyContent: 'center' }]}
              >
                <Feather name="printer" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>A4</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => setShowReprintModal(false)} style={[styles.ghostBtn, { marginTop: 10 }]}>
              <Text style={styles.ghostBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* RECEIPT AFTER SALE */}
      <Modal
        visible={showReceipt && !!lastSale}
        transparent
        animationType="fade"
        onRequestClose={() => setShowReceipt(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmCard}>
            <View style={{ alignItems: 'center', marginBottom: 12 }}>
              <Feather name="check-circle" size={48} color="#059669" />
            </View>
            <Text style={[styles.confirmTitle, { textAlign: 'center' }]}>Sale Complete!</Text>
            <Text style={[styles.confirmMessage, { textAlign: 'center' }]}>
              Total: {formatCurrency(lastSale?.total || 0)}{'\n'}
              Profit: {formatCurrency(lastSale?.totalProfit || 0)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => { printReceipt(lastSale, 'pos'); setShowReceipt(false); }}
                style={[styles.smallBtn, { flex: 1, backgroundColor: '#f97316', justifyContent: 'center' }]}
              >
                <Feather name="printer" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>POS</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { printReceipt(lastSale, 'a4'); setShowReceipt(false); }}
                style={[styles.smallBtn, { flex: 1, backgroundColor: '#2563eb', justifyContent: 'center' }]}
              >
                <Feather name="printer" size={14} color="#fff" />
                <Text style={styles.smallBtnText}>A4</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => setShowReceipt(false)} style={[styles.ghostBtn, { marginTop: 10 }]}>
              <Text style={styles.ghostBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {saleComplete && lastSale && (
        <View style={styles.toast}>
          <Feather name="check-circle" size={16} color="#fff" />
          <Text style={styles.toastText}>Profit: {formatCurrency(lastSale.totalProfit)}</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  loadingSpinner: {
    width: 78, height: 78, borderRadius: 39,
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  loadingText: { color: '#475569', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  loadingSubtext: { color: '#94a3b8', fontSize: 12, marginTop: 6, textAlign: 'center' },

  headerBanner: {
    paddingHorizontal: 16, paddingTop: 16, paddingBottom: 18,
    borderBottomLeftRadius: 20, borderBottomRightRadius: 20,
  },
  shopIcon: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center',
  },
  shopLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 10 },
  shopName: { color: '#fff', fontSize: 14, fontWeight: '800' },

  tabsWrapper: { backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  tabsScroll: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  tabBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 8,
    borderRadius: 20, backgroundColor: '#f1f5f9',
  },
  tabLabel: { fontSize: 13, fontWeight: '600', color: '#64748b' },

  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  posHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  mutedText: { fontSize: 12, color: '#64748b' },
  stockChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#f1f5f9', borderRadius: 20,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  stockChipText: { fontSize: 11, color: '#334155', fontWeight: '600' },

  cartBtn: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: '#059669', justifyContent: 'center', alignItems: 'center',
    position: 'relative',
  },
  cartBadge: {
    position: 'absolute', top: -4, right: -4,
    backgroundColor: '#dc2626', width: 22, height: 22, borderRadius: 11,
    justifyContent: 'center', alignItems: 'center',
  },
  cartBadgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },

  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 6 },
  searchBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0',
    paddingHorizontal: 12, height: 44,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0f172a' },
  iconBtn: {
    width: 44, height: 44, borderRadius: 12,
    justifyContent: 'center', alignItems: 'center',
  },
  scanHint: { fontSize: 10, color: '#94a3b8', marginBottom: 14, fontStyle: 'italic' },

  categoryChipsScroll: { gap: 8, paddingVertical: 8, paddingRight: 8, marginBottom: 4 },

  productsGrid: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10,
  },
  productCard: {
    width: '48%', backgroundColor: '#fff', borderRadius: 12,
    padding: 8, borderWidth: 1, borderColor: '#f1f5f9',
  },
  productImageWrap: {
    width: '100%', height: 100, borderRadius: 8, overflow: 'hidden',
    backgroundColor: '#f1f5f9', marginBottom: 6, position: 'relative',
  },
  productImage: { width: '100%', height: '100%' },
  discountBadge: {
    position: 'absolute', top: 4, right: 4,
    backgroundColor: '#dc2626', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8,
  },
  discountBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  variantBadge: {
    position: 'absolute', bottom: 4, left: 4, flexDirection: 'row',
    alignItems: 'center', gap: 2, backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
  },
  variantBadgeText: { color: '#fff', fontSize: 9 },
  productTitle: { fontSize: 12, fontWeight: '600', color: '#1e293b', minHeight: 30 },
  productCategory: {
    fontSize: 10, color: '#059669', fontWeight: '600',
    marginTop: 2, marginBottom: 2,
    textTransform: 'uppercase', letterSpacing: 0.2,
  },
  productPrice: { fontSize: 13, fontWeight: '800', color: '#059669' },
  strikePrice: { fontSize: 10, color: '#94a3b8', textDecorationLine: 'line-through' },
  productStock: { fontSize: 10, color: '#64748b' },
  addBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    backgroundColor: '#059669', borderRadius: 8, paddingVertical: 6,
  },
  addBtnText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  transferMiniBtn: {
    backgroundColor: '#2563eb', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 6, justifyContent: 'center', alignItems: 'center',
  },
  loadMoreBtn: {
    marginTop: 14, alignSelf: 'center',
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#059669', borderRadius: 10,
    paddingHorizontal: 18, paddingVertical: 10,
  },
  loadMoreText: { color: '#fff', fontSize: 13, fontWeight: '600' },

  card: {
    backgroundColor: '#fff', borderRadius: 12, padding: 12,
    borderWidth: 1, borderColor: '#f1f5f9',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03, shadowRadius: 4, elevation: 1,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', flex: 1, marginRight: 8 },
  amount: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  metaText: { fontSize: 11, color: '#64748b', marginTop: 3 },
  receiptIdText: { fontSize: 10, color: '#94a3b8', fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', marginTop: 4 },

  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10,
  },
  pillText: { fontSize: 10, fontWeight: '700' },

  actionBtnWide: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8,
  },
  actionBtnWideText: { fontSize: 11, fontWeight: '700' },

  smallBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#059669', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  smallBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },

  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0',
  },
  chipActive: { backgroundColor: '#d1fae5', borderColor: '#059669' },
  chipText: { fontSize: 11, color: '#475569', fontWeight: '600' },
  chipTextActive: { color: '#059669' },

  emptyState: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  emptyText: { color: '#94a3b8', fontSize: 13, textAlign: 'center', paddingHorizontal: 30 },

  pagination: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 14 },
  paginationBtn: { backgroundColor: '#e2e8f0', padding: 8, borderRadius: 8 },
  paginationText: { fontSize: 12, color: '#334155' },

  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center', alignItems: 'center', padding: 20,
  },
  pickerCard: { backgroundColor: '#fff', borderRadius: 14, padding: 8, width: '100%', maxWidth: 380 },
  pickerTitle: {
    fontSize: 13, fontWeight: '700', color: '#334155',
    padding: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  pickerOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12 },
  pickerOptionActive: { backgroundColor: '#eff6ff' },
  pickerOptionText: { fontSize: 14, color: '#334155' },
  pickerOptionTextActive: { color: '#2563eb', fontWeight: '700' },

  sheetOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, flex: 1 },
  sheetHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  sheetTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  sheetClose: {
    width: 32, height: 32, borderRadius: 8,
    backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center',
  },
  sheetFooter: { padding: 16, borderTopWidth: 1, borderTopColor: '#f1f5f9' },

  fieldLabel: { fontSize: 12, fontWeight: '600', color: '#334155', marginBottom: 6, marginTop: 4 },
  input: {
    backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0',
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, color: '#0f172a',
  },
  selectRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },

  primaryBtn: {
    backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 13,
    alignItems: 'center', justifyContent: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  ghostBtn: {
    paddingVertical: 13, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#f1f5f9', borderRadius: 12,
  },
  ghostBtnText: { color: '#475569', fontSize: 14, fontWeight: '600' },

  confirmCard: { backgroundColor: '#fff', borderRadius: 16, padding: 20, width: '100%', maxWidth: 380 },
  confirmTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a', marginBottom: 8 },
  confirmMessage: { fontSize: 13, color: '#475569', marginBottom: 16, lineHeight: 19 },

  infoBox: { backgroundColor: '#eff6ff', borderRadius: 12, padding: 12, marginVertical: 8, gap: 4 },
  infoLabel: { fontSize: 11, color: '#64748b' },
  infoValue: { fontSize: 14, fontWeight: '700', color: '#0f172a', marginBottom: 4 },
  modalProductTitle: { fontSize: 15, fontWeight: '700', color: '#1e293b', marginBottom: 4 },
  modalProductImg: { width: 60, height: 60, borderRadius: 8, backgroundColor: '#f1f5f9' },

  variantOption: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, padding: 12,
  },
  variantOptionActive: { borderColor: '#059669', backgroundColor: '#f0fdf4' },
  qtyStepper: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  qtyBtn: {
    width: 36, height: 36, borderRadius: 8,
    backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center',
  },
  qtyInput: {
    flex: 1, borderWidth: 1, borderColor: '#e2e8f0',
    borderRadius: 10, paddingVertical: 8, fontSize: 16, fontWeight: '700',
  },
  qtyDisplay: {
    minWidth: 32, textAlign: 'center', fontSize: 14, fontWeight: '700', color: '#0f172a',
  },
  removeBtn: {
    width: 32, height: 32, borderRadius: 8,
    backgroundColor: '#fee2e2', justifyContent: 'center', alignItems: 'center',
  },

  cartItem: {
    backgroundColor: '#f8fafc', borderRadius: 12, padding: 10, marginBottom: 10,
    borderWidth: 1, borderColor: '#f1f5f9',
  },
  cartItemImg: { width: 60, height: 60, borderRadius: 8, backgroundColor: '#f1f5f9' },

  payBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 10, borderRadius: 10,
    backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#e2e8f0',
  },
  payBtnText: { fontSize: 11, fontWeight: '700', color: '#475569' },

  totalsBox: {
    backgroundColor: '#f8fafc', borderRadius: 12, padding: 12,
    marginTop: 14, gap: 8, borderWidth: 1, borderColor: '#f1f5f9',
  },
  totalsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  totalsLabel: { fontSize: 13, color: '#475569' },
  totalsValue: { fontSize: 13, fontWeight: '700', color: '#0f172a' },

  toast: {
    position: 'absolute', bottom: 30, left: 20, right: 20,
    backgroundColor: '#059669', borderRadius: 12, padding: 12,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 8, elevation: 5,
  },
  toastText: { color: '#fff', fontSize: 13, fontWeight: '700' },
});