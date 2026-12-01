 // screens/Products.jsx
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, Modal,
  Image, ActivityIndicator, Alert, Platform, KeyboardAvoidingView,
  RefreshControl, Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as XLSX from 'xlsx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection, getDocs, doc, deleteDoc, writeBatch, addDoc,
  serverTimestamp, updateDoc, query, orderBy, setDoc, getDoc, limit,
} from 'firebase/firestore';
import { ref, deleteObject } from 'firebase/storage';
import { db, storage } from '../../firebase';
import ProductForm from '../ProductForm';
import { useAuth } from '../../context/AuthContext';

// ----- Config -----
const ADMIN_PASSWORD = 'admin123';
const PRODUCTS_INITIAL_VISIBLE = 24;
const PRODUCTS_LOAD_MORE_STEP = 24;
const PRODUCTS_MAX_VISIBLE = 240;
const SEARCH_DEBOUNCE_MS = 250;
const TRANSFERS_QUERY_LIMIT = 500;
const DELETED_QUERY_LIMIT = 300;
const FETCH_TIMEOUT_MS = 20000;

const CATEGORY_SUBCATEGORY_MAP = {
  Footware: ['Sneakers', 'Crocks', 'Slides', 'Official', 'Boots'],
  Trousers: ['Jeans', 'Sweats', 'Official Trousers', 'Chinos'],
  Sets: ['Shorts Set', 'Jeans Set', 'Sweats Set', 'Summer Set'],
  Tracksuits: [],
  Hoodies: ['Zipper', 'Sweaters'],
  Bags: [''], Scarfs: [''],
  Headwear: ['Caps', 'Bucket Hats', 'Marvins'],
  Tops: ['T-Shirts', 'Summer Shirts', 'Leather Shirts', 'Official Shirts', 'Singlets', 'Casual Shirts', 'Crop Tops', 'Polo Shirts', 'Jersey'],
  Belts: ['Leather Belts', 'Fabric Belts', 'Chain Belts'],
  Underwears: ['Boxers', 'Briefs', 'Trunks'],
  Glasses: ['Sunglasses', 'Optical', 'Blue Light'],
  Shorts: ['denim', 'sweat', 'summer'],
  Jackets: ['Leather', 'Denim', 'Puff Jacket', 'Woolen', 'College'],
  Sweater: ['Sweat Shirt', 'Sweater'],
};
const CATEGORIES = Object.keys(CATEGORY_SUBCATEGORY_MAP);
const ALL_SUBCATEGORIES = Object.values(CATEGORY_SUBCATEGORY_MAP).flat();

const BRANDS = [
  'Amateur','Ami Paris','Amiri','Art the Master','Archemaster','Balenciaga','Balmain','Billionaire',
  'Birkenstock','Blackpills','Bottega Veneta','Broken Planet','Burberry','California','Cartier',
  'Casablanca','Champion','Choppers','Christian Dior','Christian Louboutin','Chrome Hearts','Cortez',
  'Cpsp','Dolce & Gabbana','Dsquared2','Emporio Armani','Fendi','Fendi Roma','Ferragamo','Graffiti',
  'Givenchy','Gucci','Hellstar','High Fashion','Hermès','Kenzo Paris','Lacoste','Lanvin',
  'Lawfoo Blessings','Louis Vuitton','Louboutin Louis','Loro Piana','Lululemon','Maison','Mastermind',
  'Marni','Miu Miu','Moncler','Mschf','New Balance','New Wave','Nike','Niko','Off-White','Onsevenine',
  'Ordinary','Prada','Pushmonkey','Philipp Plein','Rage','Raw','Rhude','Rick Owens','Reebok',
  'Represent Heavy','Saint Seiya','Saucony','Streetwear','Timberland','Tommy Hilfiger','Tory Burch',
  'Vetements','Valentino','Versace','Waao','Zara','Alo','Asics','Jw Anderson','Goodbrand','Mischief',
  'Bosozo','Trapstar',
];

// ============ useSidebar ============
const useSidebar = () => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem('sidebarCollapsed');
        if (saved !== null) setCollapsed(saved === 'true');
      } catch {}
    })();
  }, []);

  useEffect(() => {
    AsyncStorage.setItem('sidebarCollapsed', String(collapsed)).catch(() => {});
  }, [collapsed]);

  return { collapsed, setCollapsed, mobileMenuOpen, setMobileMenuOpen };
};

// ============ HELPERS ============
const generateRandomId = () => Math.floor(10000000 + Math.random() * 90000000).toString();

const getStorageRefFromUrl = (url) => {
  if (!url) return null;
  try {
    const baseUrl = 'https://firebasestorage.googleapis.com/v0/b/';
    const bucketStart = url.indexOf(baseUrl) + baseUrl.length;
    const bucketEnd = url.indexOf('/', bucketStart);
    const pathStart = url.indexOf('/o/', bucketEnd) + 3;
    const pathEnd = url.indexOf('?', pathStart);
    const encodedPath = url.substring(pathStart, pathEnd !== -1 ? pathEnd : undefined);
    const decodedPath = decodeURIComponent(encodedPath);
    return ref(storage, decodedPath);
  } catch (e) { console.error('Storage URL parse error:', e); return null; }
};

const formatProfit = (product) => {
  const cost = product.costPrice || 0;
  const selling = product.price || 0;
  const profit = selling - cost;
  const percent = cost > 0 ? (profit / cost) * 100 : 0;
  return { amount: profit, percent };
};

const getStockForLocation = (product, location) => {
  if (location === 'warehouse') return product.quantity || 0;
  if (location === 'kilimani') return product.kilimaniStock || 0;
  if (location === 'imenti') return product.imentiStock || 0;
  return 0;
};

const formatDate = (ts) => {
  if (!ts) return '-';
  if (ts instanceof Date) return ts.toLocaleString();
  return new Date(ts).toLocaleString();
};

// ============ UI PRIMITIVES ============
const SelectField = ({ label, value, display, onSelect, options, placeholder = 'Select' }) => {
  const [open, setOpen] = useState(false);
  const displayText = display || value || placeholder;
  return (
    <>
      <TouchableOpacity style={styles.selectBtn} onPress={() => setOpen(true)} activeOpacity={0.7}>
        <Text style={[styles.selectText, { color: value && value !== 'all' ? '#0f172a' : '#94a3b8' }]} numberOfLines={1}>
          {displayText}
        </Text>
        <Feather name="chevron-down" size={14} color="#94a3b8" />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>{label}</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {options.map((opt) => {
                const v = typeof opt === 'string' ? opt : opt.value;
                const l = typeof opt === 'string' ? opt : opt.label;
                return (
                  <TouchableOpacity
                    key={v}
                    style={[styles.pickerOption, value === v && styles.pickerOptionActive]}
                    onPress={() => { onSelect(v); setOpen(false); }}
                  >
                    <Text style={[styles.pickerOptionText, value === v && styles.pickerOptionTextActive]} numberOfLines={1}>{l}</Text>
                    {value === v && <Feather name="check" size={16} color="#2563eb" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
};

const SheetModal = ({ visible, onClose, title, children, footer, fullScreen = false }) => (
  <Modal visible={visible} transparent={!fullScreen} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={fullScreen ? { flex: 1, backgroundColor: '#fff' } : styles.sheetOverlay}
    >
      {fullScreen ? (
        <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }} edges={['top', 'bottom']}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={styles.sheetClose}>
              <Feather name="x" size={20} color="#64748b" />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer && <View style={styles.sheetFooter}>{footer}</View>}
        </SafeAreaView>
      ) : (
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={styles.sheetClose}>
              <Feather name="x" size={20} color="#64748b" />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer && <View style={styles.sheetFooter}>{footer}</View>}
        </View>
      )}
    </KeyboardAvoidingView>
  </Modal>
);

const EmptyState = ({ icon = 'inbox', message }) => (
  <View style={styles.emptyState}>
    <Feather name={icon} size={44} color="#cbd5e1" />
    <Text style={styles.emptyText}>{message}</Text>
  </View>
);

// ============ MAIN ============
export default function Products({ userRole: userRoleProp }) {
  const { userRole: userRoleFromAuth } = useAuth();
  const rawRole = userRoleProp || userRoleFromAuth || '';
  const userRole = String(rawRole).trim().toLowerCase();
  const isWarehouse = userRole === 'warehouse';
  const isAdmin = userRole === 'admin';

  const { collapsed, setCollapsed, mobileMenuOpen, setMobileMenuOpen } = useSidebar();

  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingError, setLoadingError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedSubcategory, setSelectedSubcategory] = useState('all');
  const [selectedBrand, setSelectedBrand] = useState('all');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [categories] = useState(CATEGORIES);
  const [subcategories, setSubcategories] = useState(ALL_SUBCATEGORIES);
  const [visibleCount, setVisibleCount] = useState(PRODUCTS_INITIAL_VISIBLE);

  const [lowWarehouseThreshold, setLowWarehouseThreshold] = useState(5);
  const [lowShopThreshold, setLowShopThreshold] = useState(5);
  const [filterLowWarehouse, setFilterLowWarehouse] = useState(false);
  const [filterLowKilimani, setFilterLowKilimani] = useState(false);
  const [filterLowImenti, setFilterLowImenti] = useState(false);
  const [filterOutOfStock, setFilterOutOfStock] = useState(false);

  const [drawerVisible, setDrawerVisible] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [viewDrawerVisible, setViewDrawerVisible] = useState(false);
  const [viewProduct, setViewProduct] = useState(null);

  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [selectedProducts, setSelectedProducts] = useState(new Set());

  // Transfer
  const [transferModal, setTransferModal] = useState(null);
  const [selectedVariantIndex, setSelectedVariantIndex] = useState(0);
  const [transferTargetShop, setTransferTargetShop] = useState('kilimani');
  const [transferQuantity, setTransferQuantity] = useState(1);
  const [transferring, setTransferring] = useState(false);

  // Clear images
  const [clearImagesConfirm, setClearImagesConfirm] = useState(false);
  const [clearingImages, setClearingImages] = useState(false);

  // Image manager
  const [imageManagerVisible, setImageManagerVisible] = useState(false);
  const [imageManagerProduct, setImageManagerProduct] = useState(null);
  const [selectedImages, setSelectedImages] = useState(new Set());
  const [deletingImages, setDeletingImages] = useState(false);

  // Import
  const [importModal, setImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);

  // Scanner
  const [isSerialSupported, setIsSerialSupported] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [selectedPort, setSelectedPort] = useState(null);
  const [reader, setReader] = useState(null);
  const [lastScannedBarcode, setLastScannedBarcode] = useState('');
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanBuffer, setScanBuffer] = useState('');
  const searchInputRef = useRef(null);
  const scanInputRef = useRef(null);

  // Tabs
  const [activeTab, setActiveTab] = useState('warehouse');
  const [tabLoading, setTabLoading] = useState(false);

  // History & deleted
  const [transfers, setTransfers] = useState([]);
  const [loadingTransfers, setLoadingTransfers] = useState(false);
  const [deletedProducts, setDeletedProducts] = useState([]);
  const [loadingDeleted, setLoadingDeleted] = useState(false);

  // Password
  const [passwordModal, setPasswordModal] = useState(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState(false);

  // ⭐ Loading protection refs
  const fetchTimeoutRef = useRef(null);
  const fetchedForRoleRef = useRef(null);

  const allowedTabs = useMemo(() => {
    if (isWarehouse) return ['warehouse', 'history'];
    if (isAdmin) return ['products', 'warehouse', 'kilimani', 'imenti', 'history', 'deleted'];
    return ['warehouse', 'kilimani', 'imenti', 'history'];
  }, [isWarehouse, isAdmin]);

  useEffect(() => {
    if (isWarehouse && activeTab !== 'warehouse') { setActiveTab('warehouse'); return; }
    if (!isAdmin && activeTab === 'products') { setActiveTab('warehouse'); }
  }, [isWarehouse, isAdmin, activeTab]);

  // One-time switch admin → products tab
  const firstSwitchRef = useRef(false);
  useEffect(() => {
    if (!firstSwitchRef.current && isAdmin) {
      firstSwitchRef.current = true;
      setActiveTab('products');
    }
  }, [isAdmin]);

  // ========== DRAWER PERSISTENCE ==========
  const saveDrawerState = async (open, editProduct = null) => {
    try {
      await AsyncStorage.setItem('productForm_open', JSON.stringify(open));
      if (editProduct) {
        await AsyncStorage.setItem('productForm_editId', editProduct.id);
      } else {
        await AsyncStorage.removeItem('productForm_editId');
      }
    } catch {}
  };

  const loadDrawerState = async () => {
    try {
      const open = await AsyncStorage.getItem('productForm_open');
      if (open === 'true') {
        const editId = await AsyncStorage.getItem('productForm_editId');
        return { open: true, editId: editId || null };
      }
      return { open: false, editId: null };
    } catch {
      return { open: false, editId: null };
    }
  };

  const openDrawer = (product = null) => {
    if (!isAdmin) {
      console.warn('Edit/Create product denied: admin role required.', { userRole });
      return;
    }
    setEditingProduct(product);
    setDrawerVisible(true);
    saveDrawerState(true, product);
  };

  const closeDrawer = () => {
    setDrawerVisible(false);
    setEditingProduct(null);
    saveDrawerState(false);
    AsyncStorage.removeItem('productForm_editId').catch(() => {});
  };

  // Restore on role change
  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      const { open, editId } = await loadDrawerState();
      if (open) {
        if (editId) {
          const product = products.find((p) => p.id === editId);
          openDrawer(product || null);
        } else {
          openDrawer(null);
        }
      }
    })();
  }, [isAdmin]);

  // Restore after products load
  useEffect(() => {
    if (loading || !isAdmin) return;
    (async () => {
      const { open, editId } = await loadDrawerState();
      if (open && editId) {
        const product = products.find((p) => p.id === editId);
        openDrawer(product || null);
      }
    })();
  }, [loading, products, isAdmin]);

  // ========== SUBCATEGORY ==========
  useEffect(() => {
    if (selectedCategory === 'all') {
      setSubcategories(ALL_SUBCATEGORIES);
    } else {
      setSubcategories(CATEGORY_SUBCATEGORY_MAP[selectedCategory] || []);
    }
    if (selectedSubcategory !== 'all' && !subcategories.includes(selectedSubcategory)) {
      setSelectedSubcategory('all');
    }
  }, [selectedCategory]);

  // ========== FETCH EFFECT — once per role, with timeout ==========
  useEffect(() => {
    if (!userRole) return;          // wait for role
    if (fetchedForRoleRef.current === userRole) return;

    fetchedForRoleRef.current = userRole;
    setLoadingError(null);
    setLoading(true);

    // 20s safety — release loading no matter what
    if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current);
    fetchTimeoutRef.current = setTimeout(() => {
      console.warn('[Products] Fetch timeout — releasing loading screen');
      setLoading(false);
      setRefreshing(false);
    }, FETCH_TIMEOUT_MS);

    fetchAllData();

    return () => {
      if (fetchTimeoutRef.current) {
        clearTimeout(fetchTimeoutRef.current);
        fetchTimeoutRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole]);

  // ========== FETCH ALL (progressive) ==========
  const fetchAllData = async () => {
    try {
      await fetchProducts();  // Phase 1 — blocking (POS shows fast)
    } catch (err) {
      console.error('[Products] fetchProducts error:', err);
      setLoadingError('Could not load products. Please retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
      if (fetchTimeoutRef.current) {
        clearTimeout(fetchTimeoutRef.current);
        fetchTimeoutRef.current = null;
      }
    }

    // Phase 2 — background (never blocks loading screen)
    Promise.allSettled([
      fetchTransferHistory(),
      isAdmin ? fetchDeletedProducts() : Promise.resolve(),
    ]).catch((e) => console.error('[Products] background fetch error:', e));
  };

  // ========== FETCHERS ==========
  const fetchProducts = async () => {
    const snapshot = await getDocs(collection(db, 'products'));
    const productsData = snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ...data,
        quantity: data.quantity ?? 0,
        kilimaniStock: data.kilimaniStock ?? 0,
        imentiStock: data.imentiStock ?? 0,
        variants: data.variants || [],
        subcategory: data.subcategory || '',
        brand: data.brand || '',
        timestamp: data.timestamp?.toDate?.() || new Date(),
      };
    });
    setProducts(productsData);
    setVisibleCount(PRODUCTS_INITIAL_VISIBLE);
  };

  const fetchTransferHistory = async () => {
    setLoadingTransfers(true);
    try {
      const q = query(collection(db, 'transfers'), orderBy('timestamp', 'desc'), limit(TRANSFERS_QUERY_LIMIT));
      const snapshot = await getDocs(q);
      setTransfers(snapshot.docs.map((d) => ({
        id: d.id, ...d.data(),
        timestamp: d.data().timestamp?.toDate?.() || new Date(),
      })));
    } catch (e) {
      console.error('[Products] fetchTransferHistory error:', e);
    } finally {
      setLoadingTransfers(false);
    }
  };

  const fetchDeletedProducts = async () => {
    if (!isAdmin) return;
    setLoadingDeleted(true);
    try {
      const q = query(collection(db, 'deleted_products'), orderBy('deletionDate', 'desc'), limit(DELETED_QUERY_LIMIT));
      const snapshot = await getDocs(q);
      setDeletedProducts(snapshot.docs.map((d) => ({
        id: d.id, ...d.data(),
        deletionDate: d.data().deletionDate?.toDate?.() || new Date(),
        originalTimestamp: d.data().originalTimestamp?.toDate?.() || new Date(),
      })));
    } catch (e) {
      console.error('[Products] fetchDeletedProducts error:', e);
    } finally {
      setLoadingDeleted(false);
    }
  };

  // ========== SEARCH DEBOUNCE ==========
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [search]);

  // ========== MEMO DERIVATIONS ==========
  const baseFiltered = useMemo(() => {
    const searchLower = debouncedSearch.toLowerCase();
    return products.filter((p) => {
      const matchesSearch =
        !searchLower ||
        p.title?.toLowerCase().includes(searchLower) ||
        p.category?.toLowerCase().includes(searchLower) ||
        p.subcategory?.toLowerCase().includes(searchLower) ||
        p.brand?.toLowerCase().includes(searchLower) ||
        p.productNo?.includes(debouncedSearch) ||
        p.id?.toLowerCase().includes(searchLower);
      const matchesCategory = selectedCategory === 'all' || p.category === selectedCategory;
      const matchesSubcategory = selectedSubcategory === 'all' || p.subcategory === selectedSubcategory;
      const matchesBrand = selectedBrand === 'all' || p.brand === selectedBrand;
      const price = p.price || 0;
      const matchesMinPrice = !minPrice || price >= parseFloat(minPrice);
      const matchesMaxPrice = !maxPrice || price <= parseFloat(maxPrice);
      return matchesSearch && matchesCategory && matchesSubcategory && matchesBrand && matchesMinPrice && matchesMaxPrice;
    });
  }, [products, debouncedSearch, selectedCategory, selectedSubcategory, selectedBrand, minPrice, maxPrice]);

  const filteredProducts = useMemo(() => {
    return baseFiltered.filter((p) => {
      if (filterLowWarehouse && (p.quantity || 0) >= lowWarehouseThreshold) return false;
      if (filterLowKilimani && (p.kilimaniStock || 0) >= lowShopThreshold) return false;
      if (filterLowImenti && (p.imentiStock || 0) >= lowShopThreshold) return false;
      return true;
    });
  }, [baseFiltered, filterLowWarehouse, filterLowKilimani, filterLowImenti, lowWarehouseThreshold, lowShopThreshold]);

  const warehouseFiltered = useMemo(() => {
    if (!filterOutOfStock) return baseFiltered;
    return baseFiltered.filter((p) => (p.quantity || 0) === 0);
  }, [baseFiltered, filterOutOfStock]);

  const kilimaniFiltered = useMemo(() => {
    if (!filterOutOfStock) return baseFiltered;
    return baseFiltered.filter((p) => (p.kilimaniStock || 0) === 0);
  }, [baseFiltered, filterOutOfStock]);

  const imentiFiltered = useMemo(() => {
    if (!filterOutOfStock) return baseFiltered;
    return baseFiltered.filter((p) => (p.imentiStock || 0) === 0);
  }, [baseFiltered, filterOutOfStock]);

  const totalFilteredCount = filteredProducts.length;
  const selectedCount = selectedProducts.size;

  const maxForActiveTab = useMemo(() => {
    if (activeTab === 'products') return filteredProducts.length;
    if (activeTab === 'warehouse') return warehouseFiltered.length;
    if (activeTab === 'kilimani') return kilimaniFiltered.length;
    if (activeTab === 'imenti') return imentiFiltered.length;
    return 0;
  }, [activeTab, filteredProducts.length, warehouseFiltered.length, kilimaniFiltered.length, imentiFiltered.length]);

  useEffect(() => {
    setVisibleCount(PRODUCTS_INITIAL_VISIBLE);
  }, [
    activeTab, debouncedSearch, selectedCategory, selectedSubcategory, selectedBrand,
    minPrice, maxPrice, filterOutOfStock, filterLowWarehouse, filterLowKilimani, filterLowImenti,
    lowWarehouseThreshold, lowShopThreshold,
  ]);

  const renderCap = Math.min(visibleCount, PRODUCTS_MAX_VISIBLE);
  const tableSlice = useMemo(() => filteredProducts.slice(0, renderCap), [filteredProducts, renderCap]);
  const warehouseSlice = useMemo(() => warehouseFiltered.slice(0, renderCap), [warehouseFiltered, renderCap]);
  const kilimaniSlice = useMemo(() => kilimaniFiltered.slice(0, renderCap), [kilimaniFiltered, renderCap]);
  const imentiSlice = useMemo(() => imentiFiltered.slice(0, renderCap), [imentiFiltered, renderCap]);

  const hasMore = visibleCount < maxForActiveTab && visibleCount < PRODUCTS_MAX_VISIBLE;
  const cappedOut = visibleCount >= PRODUCTS_MAX_VISIBLE && maxForActiveTab > PRODUCTS_MAX_VISIBLE;

  const handleLoadMore = () => {
    setVisibleCount((prev) => Math.min(prev + PRODUCTS_LOAD_MORE_STEP, PRODUCTS_MAX_VISIBLE, maxForActiveTab));
  };

  const productsWithImages = useMemo(
    () => products.filter((p) => p.image || (p.images && p.images.length > 0)).length,
    [products]
  );

  // ========== SCANNER ==========
  const connectScanner = async () => {
    if (!isSerialSupported) {
      Alert.alert(
        'Serial Scanner Not Available',
        'Web Serial is not supported on mobile. Tap the scan icon in the search bar — it works with any Bluetooth or USB HID barcode scanner.',
      );
      return;
    }
  };

  const disconnectScanner = async () => {
    if (reader) { try { await reader.cancel(); } catch {} setReader(null); }
    if (selectedPort) { try { await selectedPort.close(); } catch {} setSelectedPort(null); }
    setIsConnected(false);
    setIsScanning(false);
    setLastScannedBarcode('');
  };

  const submitScan = (code) => {
    if (!code.trim()) return;
    const barcode = code.trim();
    setLastScannedBarcode(barcode);
    setSearch(barcode);
    setDebouncedSearch(barcode);
    setScanModalOpen(false);
    setScanBuffer('');
  };

  // ========== DELETE ==========
  const handleDelete = (productId) => {
    if (!isAdmin) { console.warn('Delete denied: admin role required.'); return; }
    Alert.alert('Delete Product', 'Are you sure you want to delete this product?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            const productDoc = await getDoc(doc(db, 'products', productId));
            if (!productDoc.exists()) return Alert.alert('Error', 'Product not found.');
            const productData = productDoc.data();
            const backupData = {
              ...productData,
              originalId: productId,
              originalTimestamp: productData.timestamp || serverTimestamp(),
              deletionDate: serverTimestamp(),
            };
            delete backupData.id;
            await addDoc(collection(db, 'deleted_products'), backupData);
            await deleteDoc(doc(db, 'products', productId));
            setProducts((prev) => prev.filter((p) => p.id !== productId));
            setDeleteConfirm(null);
            fetchDeletedProducts();
          } catch (e) { console.error(e); Alert.alert('Error', 'Failed to delete product'); }
        },
      },
    ]);
  };

  // ========== PERMANENT DELETE ==========
  const handlePermanentDelete = async (deletedProduct) => {
    if (!isAdmin) return;
    if (passwordInput !== ADMIN_PASSWORD) { setPasswordError(true); return; }
    setPasswordError(false);
    try {
      const imageUrls = [];
      if (deletedProduct.image) imageUrls.push(deletedProduct.image);
      if (deletedProduct.images && Array.isArray(deletedProduct.images)) imageUrls.push(...deletedProduct.images);
      await Promise.all(imageUrls.map(async (url) => {
        const imageRef = getStorageRefFromUrl(url);
        if (imageRef) { try { await deleteObject(imageRef); } catch (e) { console.warn('Image delete failed:', url, e); } }
      }));
      await deleteDoc(doc(db, 'deleted_products', deletedProduct.id));
      setDeletedProducts((prev) => prev.filter((d) => d.id !== deletedProduct.id));
      setPasswordModal(null);
      setPasswordInput('');
      Alert.alert('Success', 'Deleted permanently from archive and images removed.');
    } catch (e) { console.error(e); Alert.alert('Error', 'Failed to permanently delete.'); }
  };

  // ========== RESTORE ==========
  const handleRestore = (deletedProduct) => {
    if (!isAdmin) return;
    Alert.alert('Restore Product', `Restore "${deletedProduct.title}" to products?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Restore',
        onPress: async () => {
          try {
            const originalId = deletedProduct.originalId;
            const existing = await getDoc(doc(db, 'products', originalId));
            let newId = originalId;
            if (existing.exists()) {
              newId = `restored_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
            }
            const productData = { ...deletedProduct };
            delete productData.originalId;
            delete productData.originalTimestamp;
            delete productData.deletionDate;
            delete productData.id;
            productData.timestamp = serverTimestamp();
            await setDoc(doc(db, 'products', newId), productData);
            await deleteDoc(doc(db, 'deleted_products', deletedProduct.id));
            fetchProducts();
            fetchDeletedProducts();
            Alert.alert('Restored', `Product "${productData.title}" restored successfully.`);
          } catch (e) { console.error(e); Alert.alert('Error', 'Failed to restore product.'); }
        },
      },
    ]);
  };

  // ========== CLEAR IMAGES ==========
  const handleClearImages = async () => {
    if (!isAdmin || selectedProducts.size === 0) return;
    setClearImagesConfirm(false);
    setClearingImages(true);
    try {
      const productsToUpdate = products.filter((p) => selectedProducts.has(p.id));
      const allImageUrls = productsToUpdate.flatMap((p) => p.images || []);
      await Promise.all(allImageUrls.map(async (url) => {
        const imageRef = getStorageRefFromUrl(url);
        if (imageRef) { try { await deleteObject(imageRef); } catch (e) { console.warn(e); } }
      }));
      const batch = writeBatch(db);
      for (const product of productsToUpdate) {
        batch.update(doc(db, 'products', product.id), { images: [] });
      }
      await batch.commit();
      setProducts((prev) => prev.map((p) => (selectedProducts.has(p.id) ? { ...p, images: [] } : p)));
      setSelectedProducts(new Set());
    } catch (e) { console.error(e); Alert.alert('Error', 'Failed to clear images from some products.'); }
    finally { setClearingImages(false); }
  };

  // ========== TRANSFER ==========
  const handleTransferStock = async () => {
    if (!transferModal) return;
    const product = transferModal;
    const variantIndex = selectedVariantIndex;
    const variant = product.variants[variantIndex];
    if (!variant) return Alert.alert('Error', 'Selected variant not found.');
    const qty = parseInt(transferQuantity);
    if (isNaN(qty) || qty <= 0) return Alert.alert('Invalid', 'Please enter a valid positive quantity.');
    if (qty > (variant.quantity || 0)) {
      return Alert.alert('Insufficient', `Not enough stock in warehouse. Available: ${variant.quantity || 0}`);
    }
    setTransferring(true);
    try {
      const updatedVariants = product.variants.map((v, idx) => {
        if (idx === variantIndex) {
          const newVariant = { ...v };
          if (transferTargetShop === 'kilimani') {
            newVariant.kilimaniStock = (v.kilimaniStock || 0) + qty;
          } else {
            newVariant.imentiStock = (v.imentiStock || 0) + qty;
          }
          newVariant.quantity = (v.quantity || 0) - qty;
          return newVariant;
        }
        return v;
      });

      const totalQty = updatedVariants.reduce((sum, v) => sum + (parseInt(v.quantity) || 0), 0);
      const totalKilimani = updatedVariants.reduce((sum, v) => sum + (parseInt(v.kilimaniStock) || 0), 0);
      const totalImenti = updatedVariants.reduce((sum, v) => sum + (parseInt(v.imentiStock) || 0), 0);

      await updateDoc(doc(db, 'products', product.id), {
        variants: updatedVariants,
        quantity: totalQty,
        kilimaniStock: totalKilimani,
        imentiStock: totalImenti,
      });

      await addDoc(collection(db, 'transfers'), {
        productId: product.id,
        productTitle: product.title,
        productNo: product.productNo || '',
        variantSize: variant.size || '',
        variantColor: variant.color || '',
        from: 'warehouse',
        to: transferTargetShop,
        quantity: qty,
        timestamp: serverTimestamp(),
        transferredBy: userRole || 'user',
      });

      setProducts((prev) => prev.map((p) =>
        p.id === product.id
          ? { ...p, variants: updatedVariants, quantity: totalQty, kilimaniStock: totalKilimani, imentiStock: totalImenti }
          : p
      ));
      fetchTransferHistory();
      setTransferModal(null);
      setTransferQuantity(1);
      Alert.alert(
        'Success',
        `Transferred ${qty} unit(s) of variant "${variant.size || 'No size'} / ${variant.color || 'No color'}" to ${transferTargetShop === 'kilimani' ? 'Kilimani' : 'Imenti'} shop.`,
      );
    } catch (e) { console.error(e); Alert.alert('Error', 'Failed to transfer stock.'); }
    finally { setTransferring(false); }
  };

  // ========== EXPORT ==========
  const exportToExcel = async () => {
    if (!isAdmin) return;
    try {
      const exportData = products.map((p) => ({
        Title: p.title || '', 'Product No': p.productNo || '',
        'Buying Price': p.costPrice || 0, 'Selling Price': p.price || 0,
        Profit: ((p.price || 0) - (p.costPrice || 0)).toFixed(2),
        'Profit %': p.costPrice ? ((((p.price || 0) - (p.costPrice || 0)) / p.costPrice) * 100).toFixed(2) : 0,
        Discount: p.discount || 0, Category: p.category || '',
        Subcategory: p.subcategory || '', Brand: p.brand || '',
        'Warehouse Stock (Quantity)': p.quantity || 0,
        'Kilimani Stock': p.kilimaniStock || 0, 'Imenti Stock': p.imentiStock || 0,
        'Variants (Size:Color:Qty:Kilimani:Imenti)': p.variants
          ? p.variants.map((v) => `${v.size || ''}:${v.color || ''}:${v.quantity || 0}:${v.kilimaniStock || 0}:${v.imentiStock || 0}`).join('; ')
          : '',
        Size: p.size || '', Location: p.location || '',
        Description: p.description || '', 'Image URL': p.image || '',
        'Video URL': p.video || '',
        'Secondary Images': Array.isArray(p.images) ? p.images.join(', ') : '',
        'Added On': p.timestamp ? new Date(p.timestamp).toLocaleString() : '',
      }));
      const ws = XLSX.utils.json_to_sheet(exportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Products');
      const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
      const uri = FileSystem.cacheDirectory + `products_export_${new Date().toISOString().slice(0, 10)}.xlsx`;
      await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          dialogTitle: 'Export Products',
          UTI: 'org.openxmlformats.spreadsheetml.sheet',
        });
      } else {
        Alert.alert('Saved', `File: ${uri}`);
      }
    } catch (e) { console.error(e); Alert.alert('Export Failed', String(e.message || e)); }
  };

  // ========== IMPORT ==========
  const handleImportFilePick = async () => {
    if (!isAdmin) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'],
        copyToCacheDirectory: true,
      });
      if (!result.canceled && result.assets && result.assets[0]) setImportFile(result.assets[0]);
    } catch (e) { console.error(e); Alert.alert('Error', 'Failed to pick file'); }
  };

  const processImport = async () => {
    if (!isAdmin || !importFile) return;
    setImporting(true);
    setImportResult(null);
    try {
      const base64 = await FileSystem.readAsStringAsync(importFile.uri, { encoding: FileSystem.EncodingType.Base64 });
      const workbook = XLSX.read(base64, { type: 'base64' });
      const sheetName = workbook.SheetNames[0];
      const jsonData = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName]);
      const results = { success: [], errors: [] };
      const batch = writeBatch(db);
      let batchCount = 0;
      for (let i = 0; i < jsonData.length; i++) {
        const row = jsonData[i];
        const title = row['Title'] || row['title'];
        const sellingPrice = parseFloat(row['Selling Price'] || row['price'] || row['Price']) || 0;
        const buyingPrice = parseFloat(row['Buying Price'] || row['costPrice'] || 0);
        const category = row['Category'] || row['category'];
        const subcategory = row['Subcategory'] || row['subcategory'] || '';
        const brand = row['Brand'] || row['brand'] || '';
        const warehouseQty = parseInt(row['Warehouse Stock (Quantity)'] || row['Warehouse Stock'] || row['quantity'] || 0) || 0;
        const kilimaniQty = parseInt(row['Kilimani Stock'] || row['kilimaniStock'] || 0) || 0;
        const imentiQty = parseInt(row['Imenti Stock'] || row['imentiStock'] || 0) || 0;
        if (!title || !sellingPrice || !category) {
          results.errors.push(`Row ${i + 2}: Missing required fields (Title, Selling Price, Category)`); continue;
        }
        let productNo = row['Product No'] || row['productNo'];
        if (!productNo) productNo = generateRandomId();
        const existingDoc = await getDoc(doc(db, 'products', productNo));
        if (existingDoc.exists()) {
          results.errors.push(`Row ${i + 2}: Product No "${productNo}" already exists. Skipping.`); continue;
        }
        const variant = { size: row['Size'] || row['size'] || '', color: '', quantity: warehouseQty, kilimaniStock: kilimaniQty, imentiStock: imentiQty };
        const productData = {
          productNo, title, price: sellingPrice, costPrice: buyingPrice,
          discount: parseFloat(row['Discount'] || row['discount']) || 0,
          category, subcategory, brand,
          quantity: warehouseQty, kilimaniStock: kilimaniQty, imentiStock: imentiQty,
          variants: [variant], size: variant.size, colors: [],
          location: row['Location'] || row['location'] || '',
          description: row['Description'] || row['description'] || '',
          image: row['Image URL'] || row['image'] || null,
          video: row['Video URL'] || row['video'] || null,
          images: row['Secondary Images'] ? row['Secondary Images'].split(',').map((s) => s.trim()) : [],
          timestamp: serverTimestamp(),
        };
        batch.set(doc(db, 'products', productNo), productData);
        batchCount++;
        results.success.push(`Row ${i + 2}: ${title} (ID: ${productNo})`);
      }
      if (batchCount > 0) await batch.commit();
      setImportResult(results);
      fetchProducts();
    } catch (e) {
      console.error(e);
      setImportResult({ success: [], errors: [`Import failed: ${e.message}`] });
    } finally { setImporting(false); }
  };

  const closeImportModal = () => { setImportModal(false); setImportFile(null); setImportResult(null); };

  // ========== SELECTION ==========
  const toggleSelect = (productId) => {
    if (!isAdmin) return;
    const ns = new Set(selectedProducts);
    if (ns.has(productId)) ns.delete(productId); else ns.add(productId);
    setSelectedProducts(ns);
  };

  const toggleSelectAll = () => {
    if (!isAdmin) return;
    if (selectedProducts.size === filteredProducts.length) setSelectedProducts(new Set());
    else setSelectedProducts(new Set(filteredProducts.map((p) => p.id)));
  };

  // ========== IMAGE MANAGER ==========
  const openImageManager = (product) => {
    if (!isAdmin) return;
    setImageManagerProduct(product);
    setSelectedImages(new Set());
    setImageManagerVisible(true);
  };

  const toggleImageSelection = (imageUrl) => {
    if (!isAdmin) return;
    const ns = new Set(selectedImages);
    if (ns.has(imageUrl)) ns.delete(imageUrl); else ns.add(imageUrl);
    setSelectedImages(ns);
  };

  const toggleSelectAllImages = () => {
    if (!isAdmin || !imageManagerProduct) return;
    const all = imageManagerProduct.images || [];
    if (selectedImages.size === all.length) setSelectedImages(new Set());
    else setSelectedImages(new Set(all));
  };

  const handleDeleteImages = async () => {
    if (!isAdmin || !imageManagerProduct || selectedImages.size === 0) return;
    setDeletingImages(true);
    try {
      await Promise.all(Array.from(selectedImages).map(async (url) => {
        const imageRef = getStorageRefFromUrl(url);
        if (imageRef) { try { await deleteObject(imageRef); } catch (e) { console.warn(e); } }
      }));
      const remaining = (imageManagerProduct.images || []).filter((url) => !selectedImages.has(url));
      await updateDoc(doc(db, 'products', imageManagerProduct.id), { images: remaining });
      setProducts((prev) => prev.map((p) => (p.id === imageManagerProduct.id ? { ...p, images: remaining } : p)));
      setImageManagerProduct((prev) => ({ ...prev, images: remaining }));
      setSelectedImages(new Set());
    } catch (e) { console.error(e); Alert.alert('Error', 'Failed to delete some images.'); }
    finally { setDeletingImages(false); }
  };

  const handleTabChange = (tab) => {
    if (tab === activeTab) return;
    if (!allowedTabs.includes(tab)) return;
    setTabLoading(true);
    setActiveTab(tab);
    setTimeout(() => setTabLoading(false), 300);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      fetchedForRoleRef.current = null;
      await fetchAllData();
    } finally {
      setRefreshing(false);
    }
  };

  // ========== RENDER: PRODUCT CARD (shop views) ==========
  const renderProductCard = (product, location) => {
    const stock = getStockForLocation(product, location);
    const isOutOfStock = stock === 0;
    return (
      <TouchableOpacity
        key={product.id}
        style={styles.productCard}
        onPress={() => { setViewProduct(product); setViewDrawerVisible(true); }}
        activeOpacity={0.85}
      >
        <View style={styles.productImageWrap}>
          <Image source={{ uri: product.image || 'https://via.placeholder.com/200' }} style={styles.productImage} />
          {isOutOfStock && (
            <View style={styles.outOfStockOverlay}>
              <Text style={styles.outOfStockText}>OUT OF STOCK</Text>
            </View>
          )}
          <View style={styles.stockBadge}>
            <Text style={styles.stockBadgeText}>Stock: {stock}</Text>
          </View>
        </View>
        <View style={{ padding: 8 }}>
          <Text style={styles.productTitle} numberOfLines={1}>{product.title}</Text>
          <Text style={styles.productPrice}>KES {Number(product.price || 0).toLocaleString()}</Text>
          <Text style={styles.productCategory} numberOfLines={1}>
            {product.category}{product.subcategory ? ` • ${product.subcategory}` : ''}
          </Text>
          <View style={{ flexDirection: 'row', gap: 4, marginTop: 8, alignItems: 'center' }}>
            <TouchableOpacity
              onPress={() => { setViewProduct(product); setViewDrawerVisible(true); }}
              style={styles.iconBtnSmall}
            >
              <Feather name="eye" size={14} color="#475569" />
            </TouchableOpacity>
            {isAdmin && (
              <TouchableOpacity onPress={() => openDrawer(product)} style={[styles.iconBtnSmall, { backgroundColor: '#dbeafe' }]}>
                <Feather name="edit-2" size={14} color="#2563eb" />
              </TouchableOpacity>
            )}
            {isAdmin && (
              <TouchableOpacity onPress={() => setDeleteConfirm(product)} style={[styles.iconBtnSmall, { backgroundColor: '#fee2e2' }]}>
                <Feather name="trash-2" size={14} color="#dc2626" />
              </TouchableOpacity>
            )}
            <View style={{ flex: 1 }} />
            <View style={[styles.stockPill, { backgroundColor: isOutOfStock ? '#fee2e2' : '#dcfce7' }]}>
              <Text style={[styles.stockPillText, { color: isOutOfStock ? '#991b1b' : '#166534' }]}>
                {isOutOfStock ? 'Out' : 'In'}
              </Text>
            </View>
          </View>
          {(isWarehouse || isAdmin) && location === 'warehouse' && (
            <TouchableOpacity
              onPress={() => {
                setTransferModal(product);
                setSelectedVariantIndex(0);
                setTransferTargetShop('kilimani');
                setTransferQuantity(1);
              }}
              style={styles.transferBtnSmall}
            >
              <Feather name="repeat" size={12} color="#fff" />
              <Text style={styles.transferBtnSmallText}>Transfer</Text>
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  // ========== RENDER: ADMIN ROW ==========
  const renderAdminProductRow = (product) => {
    const { amount: profitAmount, percent: profitPercent } = formatProfit(product);
    const isWarehouseLow = (product.quantity || 0) < lowWarehouseThreshold;
    const isKilimaniLow = (product.kilimaniStock || 0) < lowShopThreshold;
    const isImentiLow = (product.imentiStock || 0) < lowShopThreshold;
    const variantCount = product.variants ? product.variants.length : 0;
    const isSelected = selectedProducts.has(product.id);
    return (
      <View key={product.id} style={[styles.adminProductCard, isSelected && { borderColor: '#2563eb', borderWidth: 2 }]}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity onPress={() => toggleSelect(product.id)} style={styles.checkboxWrap}>
            <View style={[styles.checkbox, isSelected && styles.checkboxActive]}>
              {isSelected && <Feather name="check" size={12} color="#fff" />}
            </View>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setViewProduct(product); setViewDrawerVisible(true); }}>
            <Image source={{ uri: product.image || 'https://via.placeholder.com/50' }} style={styles.adminProductImage} />
          </TouchableOpacity>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TouchableOpacity onPress={() => { setViewProduct(product); setViewDrawerVisible(true); }}>
              <Text style={styles.adminProductTitle} numberOfLines={1}>{product.title}</Text>
            </TouchableOpacity>
            <Text style={styles.adminProductId}>#{product.productNo} · ID: {product.id.slice(0, 8)}</Text>
            <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
              <View style={styles.smallPill}><Text style={styles.smallPillText}>{product.category}</Text></View>
              {product.brand ? <View style={styles.smallPill}><Text style={styles.smallPillText}>{product.brand}</Text></View> : null}
              {product.discount ? <View style={[styles.smallPill, { backgroundColor: '#dcfce7' }]}><Text style={[styles.smallPillText, { color: '#166534' }]}>{product.discount}% off</Text></View> : null}
            </View>
          </View>
        </View>
        <View style={styles.adminProductMetrics}>
          <View style={{ flex: 1 }}><Text style={styles.metricLabel}>Buy</Text><Text style={styles.metricValue}>KSh {Number(product.costPrice || 0).toLocaleString()}</Text></View>
          <View style={{ flex: 1 }}><Text style={styles.metricLabel}>Sell</Text><Text style={styles.metricValue}>KSh {Number(product.price || 0).toLocaleString()}</Text></View>
          <View style={{ flex: 1 }}><Text style={styles.metricLabel}>Profit</Text><Text style={[styles.metricValue, { color: profitAmount >= 0 ? '#16a34a' : '#dc2626' }]}>{profitPercent.toFixed(0)}%</Text></View>
        </View>
        <View style={styles.adminProductStock}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Feather name="package" size={11} color="#64748b" /><Text style={[styles.stockLabel, isWarehouseLow && { color: '#dc2626', fontWeight: '800' }]}>W: {product.quantity || 0}</Text></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Feather name="home" size={11} color="#2563eb" /><Text style={[styles.stockLabel, isKilimaniLow && { color: '#dc2626', fontWeight: '800' }]}>K: {product.kilimaniStock || 0}</Text></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Feather name="home" size={11} color="#9333ea" /><Text style={[styles.stockLabel, isImentiLow && { color: '#dc2626', fontWeight: '800' }]}>I: {product.imentiStock || 0}</Text></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Feather name="layers" size={11} color="#64748b" /><Text style={styles.stockLabel}>{variantCount}v</Text></View>
        </View>
        <View style={styles.adminActionRow}>
          <TouchableOpacity style={[styles.actionBtnWide, { backgroundColor: '#f1f5f9' }]} onPress={() => { setViewProduct(product); setViewDrawerVisible(true); }}>
            <Feather name="eye" size={12} color="#475569" /><Text style={[styles.actionBtnWideText, { color: '#475569' }]}>View</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionBtnWide, { backgroundColor: '#dbeafe' }]} onPress={() => openDrawer(product)}>
            <Feather name="edit-2" size={12} color="#2563eb" /><Text style={[styles.actionBtnWideText, { color: '#2563eb' }]}>Edit</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionBtnWide, { backgroundColor: '#dcfce7' }]} onPress={() => openImageManager(product)}>
            <Feather name="image" size={12} color="#16a34a" /><Text style={[styles.actionBtnWideText, { color: '#16a34a' }]}>{(product.images || []).length}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionBtnWide, { backgroundColor: '#e0e7ff' }]} onPress={() => { setTransferModal(product); setSelectedVariantIndex(0); setTransferTargetShop('kilimani'); setTransferQuantity(1); }}>
            <Feather name="repeat" size={12} color="#4338ca" /><Text style={[styles.actionBtnWideText, { color: '#4338ca' }]}>Transfer</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionBtnWide, { backgroundColor: '#fee2e2' }]} onPress={() => setDeleteConfirm(product)}>
            <Feather name="trash-2" size={12} color="#dc2626" /><Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>Delete</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  // ========== LOADING / ERROR UI ==========
  if (loadingError) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.loadingContainer}>
          <Feather name="alert-triangle" size={48} color="#dc2626" />
          <Text style={[styles.loadingText, { marginTop: 12 }]}>Could not load products</Text>
          <Text style={styles.loadingSubtext}>{loadingError}</Text>
          <TouchableOpacity
            style={[styles.primaryBtn, { marginTop: 20, paddingHorizontal: 32 }]}
            onPress={() => {
              setLoadingError(null);
              fetchedForRoleRef.current = null;
              setLoading(true);
              fetchAllData();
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
          <LinearGradient colors={['#2563eb', '#4f46e5']} style={styles.loadingSpinner}>
            <ActivityIndicator size="large" color="#fff" />
          </LinearGradient>
          <Text style={styles.loadingText}>Loading products…</Text>
          <Text style={styles.loadingSubtext}>Fetching inventory</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ========== RENDER ==========
  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#2563eb']} />}
        keyboardShouldPersistTaps="handled"
      >
        <LinearGradient colors={['#2563eb', '#4f46e5']} style={styles.headerBanner} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
          <Text style={styles.headerTitle}>{isWarehouse ? 'Warehouse Inventory' : isAdmin ? 'Products' : 'Inventory'}</Text>
          <Text style={styles.headerSub}>
            {isWarehouse ? 'Manage warehouse stock and transfer items to shops.'
              : isAdmin ? 'Manage product catalog with warehouse & shop stock'
              : 'Browse inventory across warehouse and shops.'}
          </Text>
          {!isWarehouse && (
            <Text style={styles.headerStats}>Total: {products.length} · With images: {productsWithImages}</Text>
          )}
        </LinearGradient>

        <View style={{ padding: 16 }}>
          {isAdmin && (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <TouchableOpacity style={[styles.actionPill, { backgroundColor: '#dcfce7' }]} onPress={exportToExcel}>
                <Feather name="download" size={14} color="#16a34a" /><Text style={[styles.actionPillText, { color: '#16a34a' }]}>Export</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionPill, { backgroundColor: '#f3e8ff' }]} onPress={() => setImportModal(true)}>
                <Feather name="upload" size={14} color="#9333ea" /><Text style={[styles.actionPillText, { color: '#9333ea' }]}>Import</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionPill, { backgroundColor: '#2563eb' }]} onPress={() => openDrawer(null)}>
                <Feather name="plus" size={14} color="#fff" /><Text style={[styles.actionPillText, { color: '#fff' }]}>Add Product</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.searchRow}>
            <View style={styles.searchBox}>
              <Feather name="search" size={16} color="#94a3b8" />
              <TextInput
                ref={searchInputRef}
                style={styles.searchInput}
                value={search}
                onChangeText={setSearch}
                placeholder="Search title, brand, category..."
                placeholderTextColor="#94a3b8"
                autoCapitalize="none"
              />
              {search.length > 0 && (
                <TouchableOpacity onPress={() => setSearch('')}>
                  <Feather name="x-circle" size={16} color="#94a3b8" />
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity style={[styles.iconBtn, { backgroundColor: '#dbeafe' }]} onPress={() => { setScanModalOpen(true); setScanBuffer(''); }}>
              <Feather name="maximize" size={16} color="#2563eb" />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.iconBtn, { backgroundColor: '#f1f5f9' }]} onPress={connectScanner}>
              <Feather name="usb" size={16} color="#475569" />
            </TouchableOpacity>
          </View>
          {isConnected && isScanning && <Text style={styles.scanHint}>Listening for barcodes…</Text>}
          {lastScannedBarcode ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Text style={styles.scanHint}>Last scan: {lastScannedBarcode}</Text>
              <TouchableOpacity onPress={disconnectScanner}>
                <Feather name="x-circle" size={12} color="#dc2626" />
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 140 }}>
              <SelectField label="Category" value={selectedCategory} display={selectedCategory === 'all' ? 'All Categories' : selectedCategory} onSelect={(v) => { setSelectedCategory(v); setSelectedSubcategory('all'); }} options={[{ value: 'all', label: 'All Categories' }, ...categories]} />
            </View>
            <View style={{ flex: 1, minWidth: 140 }}>
              <SelectField label="Subcategory" value={selectedSubcategory} display={selectedSubcategory === 'all' ? 'All Subcategories' : selectedSubcategory} onSelect={setSelectedSubcategory} options={[{ value: 'all', label: 'All Subcategories' }, ...subcategories]} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 140 }}>
              <SelectField label="Brand" value={selectedBrand} display={selectedBrand === 'all' ? 'All Brands' : selectedBrand} onSelect={setSelectedBrand} options={[{ value: 'all', label: 'All Brands' }, ...BRANDS]} />
            </View>
            <View style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
              <TextInput style={[styles.selectBtn, { flex: 1, fontSize: 12, color: '#0f172a' }]} placeholder="Min KSh" placeholderTextColor="#94a3b8" keyboardType="numeric" value={minPrice} onChangeText={setMinPrice} />
              <TextInput style={[styles.selectBtn, { flex: 1, fontSize: 12, color: '#0f172a' }]} placeholder="Max KSh" placeholderTextColor="#94a3b8" keyboardType="numeric" value={maxPrice} onChangeText={setMaxPrice} />
            </View>
          </View>

          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Show Out of Stock Only</Text>
            <Switch value={filterOutOfStock} onValueChange={setFilterOutOfStock} trackColor={{ true: '#2563eb' }} />
          </View>

          {isAdmin && activeTab === 'products' && (
            <View style={styles.lowStockBox}>
              <Text style={styles.lowStockTitle}>Low Stock Filters</Text>
              <View style={styles.lowStockRow}>
                <Text style={styles.lowStockLabel}>Warehouse &lt;</Text>
                <TextInput style={styles.lowStockInput} keyboardType="numeric" value={String(lowWarehouseThreshold)} onChangeText={(t) => setLowWarehouseThreshold(parseInt(t) || 0)} />
                <Switch value={filterLowWarehouse} onValueChange={setFilterLowWarehouse} trackColor={{ true: '#2563eb' }} />
              </View>
              <View style={styles.lowStockRow}>
                <Text style={styles.lowStockLabel}>Kilimani &lt;</Text>
                <TextInput style={styles.lowStockInput} keyboardType="numeric" value={String(lowShopThreshold)} onChangeText={(t) => setLowShopThreshold(parseInt(t) || 0)} />
                <Switch value={filterLowKilimani} onValueChange={setFilterLowKilimani} trackColor={{ true: '#2563eb' }} />
              </View>
              <View style={styles.lowStockRow}>
                <Text style={styles.lowStockLabel}>Imenti &lt;</Text>
                <TextInput style={styles.lowStockInput} keyboardType="numeric" value={String(lowShopThreshold)} onChangeText={(t) => setLowShopThreshold(parseInt(t) || 0)} />
                <Switch value={filterLowImenti} onValueChange={setFilterLowImenti} trackColor={{ true: '#2563eb' }} />
              </View>
            </View>
          )}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 12 }}>
            {allowedTabs.map((tab) => {
              const active = activeTab === tab;
              const isDeleted = tab === 'deleted';
              const label = tab === 'products' ? 'Products' : tab === 'warehouse' ? 'Warehouse' : tab === 'kilimani' ? 'Kilimani' : tab === 'imenti' ? 'Imenti' : tab === 'history' ? 'History' : 'Deleted';
              const icon = tab === 'products' ? 'package' : tab === 'warehouse' ? 'home' : tab === 'kilimani' ? 'home' : tab === 'imenti' ? 'home' : tab === 'history' ? 'clock' : 'archive';
              const badge = tab === 'products' ? totalFilteredCount : tab === 'warehouse' ? warehouseFiltered.length : tab === 'kilimani' ? kilimaniFiltered.length : tab === 'imenti' ? imentiFiltered.length : tab === 'history' ? transfers.length : deletedProducts.length;
              return (
                <TouchableOpacity key={tab} onPress={() => handleTabChange(tab)} style={[styles.tabBtn, active && { backgroundColor: isDeleted ? '#fee2e2' : '#dbeafe', borderColor: isDeleted ? '#dc2626' : '#2563eb' }]}>
                  <Feather name={icon} size={14} color={active ? (isDeleted ? '#dc2626' : '#2563eb') : '#64748b'} />
                  <Text style={[styles.tabLabel, active && { color: isDeleted ? '#dc2626' : '#2563eb' }]}>{label}</Text>
                  {badge > 0 && <View style={[styles.tabBadge, { backgroundColor: isDeleted ? '#fee2e2' : '#dbeafe' }]}><Text style={[styles.tabBadgeText, { color: isDeleted ? '#dc2626' : '#2563eb' }]}>{badge}</Text></View>}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {tabLoading && <View style={{ alignItems: 'center', paddingVertical: 30 }}><ActivityIndicator size="large" color="#2563eb" /></View>}

          {!tabLoading && activeTab === 'products' && isAdmin && (
            <>
              {selectedCount > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <Text style={styles.metaText}>{selectedCount} selected</Text>
                  <TouchableOpacity onPress={() => setClearImagesConfirm(true)} style={[styles.actionPill, { backgroundColor: '#fed7aa' }]}>
                    <Feather name="eraser" size={14} color="#ea580c" /><Text style={[styles.actionPillText, { color: '#ea580c' }]}>Clear Images</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={toggleSelectAll} style={[styles.actionPill, { backgroundColor: '#f1f5f9' }]}>
                    <Text style={styles.actionPillText}>{selectedProducts.size === filteredProducts.length ? 'Deselect All' : 'Select All'}</Text>
                  </TouchableOpacity>
                </View>
              )}
              {tableSlice.length === 0 ? <EmptyState icon="package" message="No products match the current filters" /> : (
                <View style={{ gap: 10 }}>{tableSlice.map(renderAdminProductRow)}</View>
              )}
              {hasMore && (
                <TouchableOpacity onPress={handleLoadMore} style={styles.loadMoreBtn}>
                  <Feather name="plus" size={14} color="#fff" />
                  <Text style={styles.loadMoreText}>Load more ({maxForActiveTab - visibleCount} left)</Text>
                </TouchableOpacity>
              )}
              {cappedOut && <Text style={styles.cappedText}>Showing {renderCap} of {maxForActiveTab}. Use search to narrow down.</Text>}
            </>
          )}

          {!tabLoading && ['warehouse', 'kilimani', 'imenti'].includes(activeTab) && (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <Text style={styles.sectionTitle}>{activeTab === 'warehouse' ? 'Warehouse Stock' : activeTab === 'kilimani' ? 'Kilimani Stock' : 'Imenti Stock'}</Text>
                <Text style={styles.metaText}>{(activeTab === 'warehouse' ? warehouseFiltered : activeTab === 'kilimani' ? kilimaniFiltered : imentiFiltered).length} items</Text>
              </View>
              {(activeTab === 'warehouse' ? warehouseSlice : activeTab === 'kilimani' ? kilimaniSlice : imentiSlice).length === 0 ? (
                <EmptyState icon="package" message={filterOutOfStock ? 'No out-of-stock products.' : 'No products match your filters.'} />
              ) : (
                <View style={styles.productGrid}>
                  {(activeTab === 'warehouse' ? warehouseSlice : activeTab === 'kilimani' ? kilimaniSlice : imentiSlice).map((p) => renderProductCard(p, activeTab))}
                </View>
              )}
              {hasMore && <TouchableOpacity onPress={handleLoadMore} style={styles.loadMoreBtn}><Feather name="plus" size={14} color="#fff" /><Text style={styles.loadMoreText}>Load more ({maxForActiveTab - visibleCount} left)</Text></TouchableOpacity>}
              {cappedOut && <Text style={styles.cappedText}>Showing {renderCap} of {maxForActiveTab}. Use search to narrow down.</Text>}
            </>
          )}

          {!tabLoading && activeTab === 'history' && (
            loadingTransfers ? <ActivityIndicator style={{ marginTop: 40 }} color="#2563eb" />
            : transfers.length === 0 ? <EmptyState icon="list" message="No transfer history yet." />
            : (
              <View style={{ gap: 10 }}>
                {transfers.map((t) => (
                  <View key={t.id} style={styles.historyCard}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={styles.historyTitle} numberOfLines={1}>{t.productTitle || 'N/A'}</Text>
                      <Text style={styles.historyQty}>×{t.quantity}</Text>
                    </View>
                    <Text style={styles.historyMeta}>{t.productNo || 'N/A'} · {t.variantSize || 'No size'}/{t.variantColor || 'No color'}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
                      <View style={[styles.smallPill, { backgroundColor: '#dbeafe' }]}><Text style={[styles.smallPillText, { color: '#2563eb' }]}>{t.from || 'warehouse'}</Text></View>
                      <Feather name="arrow-right" size={12} color="#94a3b8" />
                      <View style={[styles.smallPill, { backgroundColor: '#dcfce7' }]}><Text style={[styles.smallPillText, { color: '#16a34a' }]}>{t.to === 'kilimani' ? 'Kilimani' : 'Imenti'}</Text></View>
                    </View>
                    <Text style={styles.historyMeta}>{formatDate(t.timestamp)}</Text>
                  </View>
                ))}
              </View>
            )
          )}

          {!tabLoading && activeTab === 'deleted' && isAdmin && (
            loadingDeleted ? <ActivityIndicator style={{ marginTop: 40 }} color="#dc2626" />
            : deletedProducts.length === 0 ? <EmptyState icon="archive" message="No deleted products found." />
            : (
              <View style={{ gap: 10 }}>
                {deletedProducts.map((d) => (
                  <View key={d.id} style={styles.deletedCard}>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <Image source={{ uri: d.image || 'https://via.placeholder.com/50' }} style={styles.adminProductImage} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.adminProductTitle} numberOfLines={1}>{d.title}</Text>
                        <Text style={styles.adminProductId}>#{d.productNo} · ID: {d.originalId}</Text>
                        <Text style={styles.historyMeta}>{d.category}</Text>
                        <Text style={styles.historyMeta}>Deleted: {formatDate(d.deletionDate)}</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
                      <TouchableOpacity onPress={() => handleRestore(d)} style={[styles.actionBtnWide, { backgroundColor: '#dcfce7' }]}>
                        <Feather name="rotate-ccw" size={12} color="#16a34a" /><Text style={[styles.actionBtnWideText, { color: '#16a34a' }]}>Restore</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => { setPasswordModal(d); setPasswordInput(''); setPasswordError(false); }} style={[styles.actionBtnWide, { backgroundColor: '#fee2e2' }]}>
                        <Feather name="trash-2" size={12} color="#dc2626" /><Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>Permanent Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )
          )}
        </View>
      </ScrollView>

      {/* SCAN MODAL */}
      <SheetModal
        visible={scanModalOpen}
        onClose={() => { setScanModalOpen(false); setScanBuffer(''); }}
        title="Scan Barcode"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={() => { setScanModalOpen(false); setScanBuffer(''); }} style={[styles.ghostBtn, { flex: 1 }]}>
              <Text style={styles.ghostBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => submitScan(scanBuffer)} style={[styles.primaryBtn, { flex: 1 }]}>
              <Text style={styles.primaryBtnText}>Search</Text>
            </TouchableOpacity>
          </View>
        }
      >
        <Text style={styles.metaText}>Scan with a Bluetooth/USB barcode scanner (HID mode) or type manually.</Text>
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
          returnKeyType="search"
          onSubmitEditing={() => submitScan(scanBuffer)}
        />
      </SheetModal>

      {/* TRANSFER MODAL */}
      <SheetModal
        visible={!!transferModal}
        onClose={() => setTransferModal(null)}
        title={transferModal ? `Transfer – ${transferModal.title}` : 'Transfer'}
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={() => setTransferModal(null)} style={[styles.ghostBtn, { flex: 1 }]}>
              <Text style={styles.ghostBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleTransferStock} disabled={transferring} style={[styles.primaryBtn, { flex: 1, opacity: transferring ? 0.7 : 1 }]}>
              {transferring ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.primaryBtnText}>Transfer</Text>}
            </TouchableOpacity>
          </View>
        }
      >
        {transferModal && (
          <>
            <Text style={styles.fieldLabel}>Select Variant</Text>
            <View style={{ gap: 6, marginBottom: 12 }}>
              {(transferModal.variants || []).map((v, idx) => {
                const active = selectedVariantIndex === idx;
                return (
                  <TouchableOpacity key={idx} onPress={() => setSelectedVariantIndex(idx)} style={[styles.variantOption, active && styles.variantOptionActive]}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '700', color: active ? '#2563eb' : '#1e293b' }}>{v.size || 'No size'} / {v.color || 'No color'}</Text>
                      <Text style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>W: {v.quantity || 0} · K: {v.kilimaniStock || 0} · I: {v.imentiStock || 0}</Text>
                    </View>
                    {active && <Feather name="check-circle" size={18} color="#2563eb" />}
                  </TouchableOpacity>
                );
              })}
            </View>
            {transferModal.variants && transferModal.variants[selectedVariantIndex] && (
              <View style={{ flexDirection: 'row', gap: 8, backgroundColor: '#f1f5f9', padding: 10, borderRadius: 8, marginBottom: 12 }}>
                <View style={{ flex: 1 }}><Text style={{ fontSize: 10, color: '#64748b' }}>Warehouse</Text><Text style={{ fontSize: 14, fontWeight: '700', color: '#0f172a' }}>{transferModal.variants[selectedVariantIndex].quantity || 0}</Text></View>
                <View style={{ flex: 1 }}><Text style={{ fontSize: 10, color: '#64748b' }}>Kilimani</Text><Text style={{ fontSize: 14, fontWeight: '700', color: '#0f172a' }}>{transferModal.variants[selectedVariantIndex].kilimaniStock || 0}</Text></View>
                <View style={{ flex: 1 }}><Text style={{ fontSize: 10, color: '#64748b' }}>Imenti</Text><Text style={{ fontSize: 14, fontWeight: '700', color: '#0f172a' }}>{transferModal.variants[selectedVariantIndex].imentiStock || 0}</Text></View>
              </View>
            )}
            <Text style={styles.fieldLabel}>Target Shop</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
              {['kilimani', 'imenti'].map((shop) => {
                const active = transferTargetShop === shop;
                return (
                  <TouchableOpacity key={shop} onPress={() => setTransferTargetShop(shop)} style={[styles.payBtn, active && { backgroundColor: '#2563eb' }]}>
                    <Feather name="home" size={14} color={active ? '#fff' : '#475569'} />
                    <Text style={[styles.payBtnText, active && { color: '#fff' }]}>{shop}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={styles.fieldLabel}>Quantity</Text>
            <View style={styles.qtyStepper}>
              <TouchableOpacity onPress={() => setTransferQuantity((q) => Math.max(1, q - 1))} style={styles.qtyBtn}>
                <Feather name="minus" size={16} color="#334155" />
              </TouchableOpacity>
              <TextInput style={styles.qtyInput} value={String(transferQuantity)} onChangeText={(t) => setTransferQuantity(Math.max(1, parseInt(t) || 1))} keyboardType="numeric" textAlign="center" />
              <TouchableOpacity onPress={() => setTransferQuantity((q) => q + 1)} style={styles.qtyBtn}>
                <Feather name="plus" size={16} color="#334155" />
              </TouchableOpacity>
            </View>
          </>
        )}
      </SheetModal>

      {/* VIEW DETAILS */}
      <SheetModal visible={viewDrawerVisible && !!viewProduct} onClose={() => setViewDrawerVisible(false)} title="Product Details" fullScreen>
        {viewProduct && (
          <>
            {viewProduct.image && <Image source={{ uri: viewProduct.image }} style={{ width: '100%', height: 220, borderRadius: 12, marginBottom: 12 }} resizeMode="cover" />}
            <Text style={{ fontSize: 18, fontWeight: '800', color: '#0f172a' }}>{viewProduct.title}</Text>
            <Text style={styles.metaText}>#{viewProduct.productNo} · {viewProduct.category} / {viewProduct.subcategory || '-'} · {viewProduct.brand || '-'}</Text>
            <View style={styles.detailRow}>
              <View style={{ flex: 1 }}><Text style={styles.detailLabel}>Buy</Text><Text style={styles.detailValue}>KSh {Number(viewProduct.costPrice || 0).toLocaleString()}</Text></View>
              <View style={{ flex: 1 }}><Text style={styles.detailLabel}>Sell</Text><Text style={styles.detailValue}>KSh {Number(viewProduct.price || 0).toLocaleString()}</Text></View>
              <View style={{ flex: 1 }}><Text style={styles.detailLabel}>Profit</Text><Text style={[styles.detailValue, { color: '#16a34a' }]}>{formatProfit(viewProduct).percent.toFixed(0)}%</Text></View>
            </View>
            <View style={styles.detailRow}>
              <View style={{ flex: 1 }}><Text style={styles.detailLabel}>Warehouse</Text><Text style={styles.detailValue}>{viewProduct.quantity || 0}</Text></View>
              <View style={{ flex: 1 }}><Text style={styles.detailLabel}>Kilimani</Text><Text style={styles.detailValue}>{viewProduct.kilimaniStock || 0}</Text></View>
              <View style={{ flex: 1 }}><Text style={styles.detailLabel}>Imenti</Text><Text style={styles.detailValue}>{viewProduct.imentiStock || 0}</Text></View>
            </View>
            {viewProduct.variants && viewProduct.variants.length > 0 && (
              <>
                <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Variants ({viewProduct.variants.length})</Text>
                {viewProduct.variants.map((v, idx) => (
                  <View key={idx} style={styles.variantRow}>
                    <Text style={styles.variantRowText}>{v.size || '-'} / {v.color || '-'}</Text>
                    <Text style={styles.variantRowText}>W:{v.quantity || 0} K:{v.kilimaniStock || 0} I:{v.imentiStock || 0}</Text>
                  </View>
                ))}
              </>
            )}
            {viewProduct.description && (
              <>
                <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Description</Text>
                <Text style={styles.metaText}>{viewProduct.description}</Text>
              </>
            )}
            {viewProduct.images && viewProduct.images.length > 0 && (
              <>
                <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Secondary Images ({viewProduct.images.length})</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {viewProduct.images.map((url, idx) => (
                    <Image key={idx} source={{ uri: url }} style={{ width: 80, height: 80, borderRadius: 8 }} />
                  ))}
                </View>
              </>
            )}
            {viewProduct.video && <Text style={[styles.metaText, { marginTop: 12 }]}>Video: {viewProduct.video}</Text>}
            <Text style={[styles.metaText, { marginTop: 12 }]}>Added: {formatDate(viewProduct.timestamp)}</Text>
          </>
        )}
      </SheetModal>

      {/* EDIT / CREATE */}
      {drawerVisible && isAdmin && (
        <Modal visible animationType="slide" onRequestClose={closeDrawer}>
          <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }} edges={['top', 'bottom']}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{editingProduct ? 'Edit Product' : 'Create Product'}</Text>
              <TouchableOpacity onPress={closeDrawer} style={styles.sheetClose}>
                <Feather name="x" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
              <View style={{ padding: 16 }}>
                <ProductForm initialData={editingProduct} onSuccess={() => { closeDrawer(); fetchProducts(); }} onCancel={closeDrawer} />
              </View>
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}

      {/* DELETE CONFIRM */}
      <Modal visible={!!deleteConfirm} transparent animationType="fade" onRequestClose={() => setDeleteConfirm(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Delete Product</Text>
            <Text style={styles.confirmMessage}>Delete "{deleteConfirm?.title}"? It will be backed up to Deleted Products.</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity onPress={() => setDeleteConfirm(null)} style={[styles.ghostBtn, { flex: 1 }]}><Text style={styles.ghostBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => handleDelete(deleteConfirm.id)} style={[styles.primaryBtn, { backgroundColor: '#dc2626', flex: 1 }]}><Text style={styles.primaryBtnText}>Delete & Backup</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* PASSWORD */}
      <Modal visible={!!passwordModal} transparent animationType="fade" onRequestClose={() => setPasswordModal(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.confirmCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Feather name="shield" size={22} color="#dc2626" />
              <Text style={[styles.confirmTitle, { marginBottom: 0 }]}>Admin Password Required</Text>
            </View>
            <Text style={styles.confirmMessage}>Permanently delete "{passwordModal?.title}" from the archive? This cannot be undone.</Text>
            <TextInput style={[styles.input, { marginBottom: 8 }, passwordError && { borderColor: '#dc2626' }]} value={passwordInput} onChangeText={setPasswordInput} placeholder="Enter admin password" placeholderTextColor="#94a3b8" secureTextEntry autoCapitalize="none" />
            {passwordError && <Text style={{ color: '#dc2626', fontSize: 12, marginBottom: 8 }}>Incorrect password</Text>}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity onPress={() => { setPasswordModal(null); setPasswordInput(''); setPasswordError(false); }} style={[styles.ghostBtn, { flex: 1 }]}><Text style={styles.ghostBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => handlePermanentDelete(passwordModal)} style={[styles.primaryBtn, { backgroundColor: '#dc2626', flex: 1 }]}><Text style={styles.primaryBtnText}>Confirm</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* CLEAR IMAGES */}
      <Modal visible={clearImagesConfirm} transparent animationType="fade" onRequestClose={() => setClearImagesConfirm(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Clear Images</Text>
            <Text style={styles.confirmMessage}>Delete all secondary images from {selectedCount} products? Main images will be preserved.</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity onPress={() => setClearImagesConfirm(false)} style={[styles.ghostBtn, { flex: 1 }]}><Text style={styles.ghostBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={handleClearImages} disabled={clearingImages} style={[styles.primaryBtn, { backgroundColor: '#ea580c', flex: 1, opacity: clearingImages ? 0.7 : 1 }]}>
                {clearingImages ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.primaryBtnText}>Clear</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* IMAGE MANAGER */}
      <SheetModal
        visible={imageManagerVisible && !!imageManagerProduct}
        onClose={() => { setImageManagerVisible(false); setSelectedImages(new Set()); }}
        title={imageManagerProduct ? `Images – ${imageManagerProduct.title}` : 'Manage Images'}
        fullScreen
        footer={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity onPress={toggleSelectAllImages} style={[styles.ghostBtn, { flex: 1 }]}>
              <Text style={styles.ghostBtnText}>{selectedImages.size === (imageManagerProduct?.images || []).length ? 'Deselect All' : 'Select All'}</Text>
            </TouchableOpacity>
            {selectedImages.size > 0 && (
              <TouchableOpacity onPress={handleDeleteImages} disabled={deletingImages} style={[styles.primaryBtn, { backgroundColor: '#dc2626', flex: 1, opacity: deletingImages ? 0.7 : 1 }]}>
                {deletingImages ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.primaryBtnText}>Delete ({selectedImages.size})</Text>}
              </TouchableOpacity>
            )}
          </View>
        }
      >
        {imageManagerProduct && (imageManagerProduct.images || []).length === 0 ? (
          <EmptyState icon="image" message="No secondary images for this product." />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(imageManagerProduct?.images || []).map((url, idx) => {
              const isSel = selectedImages.has(url);
              return (
                <TouchableOpacity key={idx} onPress={() => toggleImageSelection(url)} style={{ width: '48%', position: 'relative' }}>
                  <Image source={{ uri: url }} style={{ width: '100%', height: 120, borderRadius: 8 }} />
                  <View style={[styles.imageCheck, isSel && { backgroundColor: '#2563eb' }]}>
                    {isSel && <Feather name="check" size={14} color="#fff" />}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </SheetModal>

      {/* IMPORT */}
      <SheetModal
        visible={importModal}
        onClose={closeImportModal}
        title="Import Products from Excel"
        fullScreen
        footer={
          !importResult ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity onPress={closeImportModal} style={[styles.ghostBtn, { flex: 1 }]}><Text style={styles.ghostBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={processImport} disabled={!importFile || importing} style={[styles.primaryBtn, { backgroundColor: '#9333ea', flex: 1, opacity: !importFile || importing ? 0.5 : 1 }]}>
                {importing ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.primaryBtnText}>Start Import</Text>}
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity onPress={closeImportModal} style={[styles.ghostBtn, { flex: 1 }]}><Text style={styles.ghostBtnText}>Close</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => { setImportResult(null); setImportFile(null); }} style={[styles.primaryBtn, { backgroundColor: '#9333ea', flex: 1 }]}><Text style={styles.primaryBtnText}>Import Another</Text></TouchableOpacity>
            </View>
          )
        }
      >
        {!importResult ? (
          <>
            <Text style={styles.metaText}>
              Excel columns: Title, Product No (optional), Buying Price, Selling Price, Discount,
              Category, Subcategory, Brand, Warehouse Stock, Kilimani Stock, Imenti Stock,
              Size, Location, Description, Image URL, Video URL, Secondary Images.
            </Text>
            <TouchableOpacity onPress={handleImportFilePick} style={[styles.primaryBtn, { marginTop: 12, backgroundColor: '#9333ea' }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Feather name="upload" size={16} color="#fff" />
                <Text style={styles.primaryBtnText}>{importFile ? 'Change File' : 'Pick Excel File'}</Text>
              </View>
            </TouchableOpacity>
            {importFile && <Text style={[styles.metaText, { marginTop: 8 }]}>Selected: {importFile.name}</Text>}
          </>
        ) : (
          <>
            {importResult.success.length > 0 && (
              <View style={{ marginBottom: 12 }}>
                <Text style={[styles.fieldLabel, { color: '#16a34a' }]}>✓ {importResult.success.length} imported</Text>
                {importResult.success.slice(0, 10).map((m, i) => <Text key={i} style={styles.metaText} numberOfLines={1}>• {m}</Text>)}
              </View>
            )}
            {importResult.errors.length > 0 && (
              <View>
                <Text style={[styles.fieldLabel, { color: '#dc2626' }]}>✗ {importResult.errors.length} errors</Text>
                {importResult.errors.map((m, i) => <Text key={i} style={[styles.metaText, { color: '#dc2626' }]} numberOfLines={2}>• {m}</Text>)}
              </View>
            )}
          </>
        )}
      </SheetModal>
    </SafeAreaView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  loadingSpinner: { width: 78, height: 78, borderRadius: 39, justifyContent: 'center', alignItems: 'center', marginBottom: 16 },
  loadingText: { color: '#475569', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  loadingSubtext: { color: '#94a3b8', fontSize: 12, marginTop: 6, textAlign: 'center' },

  headerBanner: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 22, borderBottomLeftRadius: 22, borderBottomRightRadius: 22 },
  headerTitle: { fontSize: 22, fontWeight: '800', color: '#fff' },
  headerSub: { fontSize: 12, color: 'rgba(219,234,254,0.95)', marginTop: 4 },
  headerStats: { fontSize: 11, color: 'rgba(255,255,255,0.8)', marginTop: 8 },

  actionPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  actionPillText: { fontSize: 12, fontWeight: '700', color: '#475569' },

  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 6 },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0f172a' },
  iconBtn: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  scanHint: { fontSize: 10, color: '#94a3b8', marginBottom: 8, fontStyle: 'italic' },

  selectBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff', borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', minHeight: 40 },
  selectText: { fontSize: 13, fontWeight: '600', flex: 1, marginRight: 6 },

  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#f8fafc', borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', padding: 10, marginBottom: 10 },
  toggleLabel: { fontSize: 12, color: '#475569', fontWeight: '600' },

  lowStockBox: { backgroundColor: '#f8fafc', borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', padding: 10, marginBottom: 10 },
  lowStockTitle: { fontSize: 11, fontWeight: '700', color: '#334155', marginBottom: 6 },
  lowStockRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  lowStockLabel: { flex: 1, fontSize: 12, color: '#475569' },
  lowStockInput: { width: 60, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: 12, textAlign: 'center', color: '#0f172a' },

  tabBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#fff' },
  tabLabel: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  tabBadge: { marginLeft: 4, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8 },
  tabBadgeText: { fontSize: 9, fontWeight: '700' },

  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  metaText: { fontSize: 11, color: '#64748b', marginTop: 2 },

  productGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 },
  productCard: { width: '48%', backgroundColor: '#fff', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#f1f5f9', marginBottom: 4 },
  productImageWrap: { width: '100%', aspectRatio: 1, position: 'relative' },
  productImage: { width: '100%', height: '100%' },
  outOfStockOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  outOfStockText: { color: '#fff', fontWeight: '800', fontSize: 14, backgroundColor: 'rgba(220,38,38,0.9)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, transform: [{ rotate: '-12deg' }] },
  stockBadge: { position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 3 },
  stockBadgeText: { color: '#fff', fontSize: 9, fontWeight: '600' },
  productTitle: { fontSize: 12, fontWeight: '700', color: '#1e293b' },
  productPrice: { fontSize: 12, fontWeight: '800', color: '#059669', marginTop: 2 },
  productCategory: { fontSize: 10, color: '#64748b', marginTop: 2 },
  iconBtnSmall: { width: 28, height: 28, borderRadius: 6, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' },
  stockPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  stockPillText: { fontSize: 9, fontWeight: '700' },
  transferBtnSmall: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: '#2563eb', borderRadius: 6, paddingVertical: 5, marginTop: 6 },
  transferBtnSmallText: { color: '#fff', fontSize: 10, fontWeight: '700' },

  adminProductCard: { backgroundColor: '#fff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#f1f5f9' },
  checkboxWrap: { justifyContent: 'flex-start', paddingTop: 4 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: '#cbd5e1', justifyContent: 'center', alignItems: 'center' },
  checkboxActive: { backgroundColor: '#2563eb', borderColor: '#2563eb' },
  adminProductImage: { width: 50, height: 50, borderRadius: 8, backgroundColor: '#f1f5f9' },
  adminProductTitle: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  adminProductId: { fontSize: 10, color: '#94a3b8', marginTop: 2, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' },
  smallPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: '#f1f5f9' },
  smallPillText: { fontSize: 9, fontWeight: '600', color: '#475569' },
  adminProductMetrics: { flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  metricLabel: { fontSize: 9, color: '#94a3b8', fontWeight: '600', textTransform: 'uppercase' },
  metricValue: { fontSize: 12, fontWeight: '700', color: '#0f172a', marginTop: 2 },
  adminProductStock: { flexDirection: 'row', gap: 12, marginTop: 8, flexWrap: 'wrap' },
  stockLabel: { fontSize: 11, color: '#475569', fontWeight: '600' },
  adminActionRow: { flexDirection: 'row', gap: 4, marginTop: 10, flexWrap: 'wrap' },
  actionBtnWide: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6 },
  actionBtnWideText: { fontSize: 10, fontWeight: '700' },

  historyCard: { backgroundColor: '#fff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#f1f5f9' },
  historyTitle: { fontSize: 13, fontWeight: '700', color: '#0f172a', flex: 1 },
  historyQty: { fontSize: 13, fontWeight: '800', color: '#059669' },
  historyMeta: { fontSize: 10, color: '#64748b', marginTop: 2 },
  deletedCard: { backgroundColor: '#fff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#fee2e2' },

  loadMoreBtn: { alignSelf: 'center', marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#2563eb', borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10 },
  loadMoreText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  cappedText: { textAlign: 'center', fontSize: 11, color: '#94a3b8', marginTop: 12 },

  emptyState: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  emptyText: { color: '#94a3b8', fontSize: 13, textAlign: 'center' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  pickerCard: { backgroundColor: '#fff', borderRadius: 14, padding: 8, width: '100%', maxWidth: 380 },
  pickerTitle: { fontSize: 13, fontWeight: '700', color: '#334155', padding: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  pickerOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12 },
  pickerOptionActive: { backgroundColor: '#eff6ff' },
  pickerOptionText: { fontSize: 14, color: '#334155', flex: 1, marginRight: 8 },
  pickerOptionTextActive: { color: '#2563eb', fontWeight: '700' },

  sheetOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '92%', flex: 1 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  sheetTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  sheetClose: { width: 32, height: 32, borderRadius: 8, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' },
  sheetFooter: { padding: 16, borderTopWidth: 1, borderTopColor: '#f1f5f9' },

  fieldLabel: { fontSize: 12, fontWeight: '600', color: '#334155', marginBottom: 6, marginTop: 4 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0f172a' },

  primaryBtn: { backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  ghostBtn: { paddingVertical: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f5f9', borderRadius: 12 },
  ghostBtnText: { color: '#475569', fontSize: 14, fontWeight: '600' },

  confirmCard: { backgroundColor: '#fff', borderRadius: 16, padding: 20, width: '100%', maxWidth: 380 },
  confirmTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a', marginBottom: 8 },
  confirmMessage: { fontSize: 13, color: '#475569', marginBottom: 16, lineHeight: 19 },

  variantOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, padding: 10 },
  variantOptionActive: { borderColor: '#2563eb', backgroundColor: '#eff6ff' },
  variantRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  variantRowText: { fontSize: 12, color: '#334155' },

  payBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: '#f1f5f9', borderRadius: 10, paddingVertical: 10 },
  payBtnText: { fontSize: 12, fontWeight: '700', color: '#475569' },

  qtyStepper: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  qtyBtn: { width: 36, height: 36, borderRadius: 8, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' },
  qtyInput: { flex: 1, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingVertical: 8, fontSize: 14, color: '#0f172a' },

  detailRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  detailLabel: { fontSize: 10, color: '#94a3b8', fontWeight: '600', textTransform: 'uppercase' },
  detailValue: { fontSize: 13, fontWeight: '700', color: '#0f172a', marginTop: 2 },

  imageCheck: { position: 'absolute', top: 6, left: 6, width: 24, height: 24, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.9)', justifyContent: 'center', alignItems: 'center' },
});