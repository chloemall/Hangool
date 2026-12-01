 // app/attendance.jsx
import { Feather } from '@expo/vector-icons';
import * as Application from 'expo-application';
import { LinearGradient } from 'expo-linear-gradient';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';

// --- CONFIGURATION ---
const ALLOWED_RADIUS_METERS = 70;
const INIT_TIMEOUT_MS = 12000;
const ADMIN_QUERY_LIMIT = 200;
const USERS_CHUNK_SIZE = 10; // Firestore `in` query limit

// Biometric policy:
//   'require_biometric'  → block if device has no enrolled biometrics (default)
//   'allow_with_device_auth' → fall back to PIN/pattern only if no biometrics
const BIOMETRIC_POLICY = 'require_biometric';

// --- HAVERSINE DISTANCE ---
const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

// --- STABLE DEVICE ID ---
const getDeviceId = async () => {
  try {
    let id;
    if (Platform.OS === 'android') {
      id = Application.getAndroidId();
    } else if (Platform.OS === 'ios') {
      id = await Application.getIosIdForVendorAsync();
    } else {
      id = 'web-' + Math.random().toString(36).substring(2, 15);
    }
    return id;
  } catch (e) {
    console.error('Device ID error', e);
    return null;
  }
};

// --- BIOMETRIC HELPERS ---
// Determines what the device can do. Used to decide whether to allow
// check-in/out at all and what message to show.
const getBiometricCapability = async () => {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();
    const supported =
      (await LocalAuthentication.supportedAuthenticationTypesAsync()) || [];

    const hasFace = supported.includes(
      LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION
    );
    const hasFingerprint = supported.includes(
      LocalAuthentication.AuthenticationType.FINGERPRINT
    );
    const hasIris = supported.includes(
      LocalAuthentication.AuthenticationType.IRIS
    );

    let label = 'Biometric';
    if (hasFace) label = 'Face ID';
    else if (hasFingerprint) label = 'Fingerprint';
    else if (hasIris) label = 'Iris';

    return {
      hasHardware,
      isEnrolled,
      supported,
      hasFace,
      hasFingerprint,
      hasIris,
      hasBiometric: hasFace || hasFingerprint || hasIris,
      label,
    };
  } catch (e) {
    console.error('Biometric capability error:', e);
    return {
      hasHardware: false,
      isEnrolled: false,
      supported: [],
      hasFace: false,
      hasFingerprint: false,
      hasIris: false,
      hasBiometric: false,
      label: 'Biometric',
    };
  }
};

// Run the biometric prompt. Returns { success, error, warning }.
// - success:true means the user authenticated (biometric OR device fallback).
// - success:false means rejected / cancelled / not enrolled / fallback used when
//   policy forbids it.
const runBiometricCheck = async (capability, reason) => {
  // 1. No hardware at all → policy decides.
  if (!capability.hasHardware) {
    if (BIOMETRIC_POLICY === 'allow_with_device_auth') {
      return { success: true, warning: 'No biometric hardware — device auth skipped.' };
    }
    return {
      success: false,
      error:
        'This device has no biometric hardware. You must use a device with fingerprint or face recognition to mark attendance.',
    };
  }

  // 2. Hardware exists but nothing enrolled → BLOCK (unless policy allows).
  if (!capability.isEnrolled) {
    if (BIOMETRIC_POLICY === 'allow_with_device_auth') {
      return { success: true, warning: 'No biometrics enrolled — device auth skipped.' };
    }
    return {
      success: false,
      error: `No ${capability.label} enrolled on this device. Please set up ${capability.label} in your device settings, then try again. A device PIN alone is not accepted for attendance.`,
    };
  }

  // 3. Run the prompt — biometric ONLY (no PIN fallback when policy is require_biometric).
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason || 'Verify your identity',
      cancelLabel: 'Cancel',
      disableDeviceFallback: BIOMETRIC_POLICY === 'require_biometric',
      fallbackLabel: 'Use device PIN',
      requireConfirmation: false,
    });

    if (result.success) return { success: true };

    // result.error can be: 'user_cancel', 'lockout', 'not_enrolled', etc.
    if (result.error === 'user_cancel' || result.error === 'system_cancel') {
      return { success: false, error: 'Verification cancelled.' };
    }
    if (result.error === 'lockout') {
      return {
        success: false,
        error: 'Too many failed attempts. Biometric is temporarily locked. Try again later.',
      };
    }
    if (result.error === 'not_enrolled') {
      return {
        success: false,
        error: `No ${capability.label} enrolled. Please set it up in device settings.`,
      };
    }
    return {
      success: false,
      error: `Verification failed (${result.error || 'unknown'}). Please try again.`,
    };
  } catch (e) {
    console.error('Biometric check error:', e);
    return { success: false, error: 'Biometric verification failed to start.' };
  }
};

// --- DATE HELPERS ---
const getTodayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fmtTime = (ts) => {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
};

const fmtDatePretty = (key) => {
  if (!key) return '—';
  try {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return key;
  }
};

const shortDeviceId = (id) => (id ? `${String(id).substring(0, 12)}…` : 'unknown');

// --- NAME RESOLUTION HELPERS ---
const pickDisplayName = (data, fallback = 'Unknown user') => {
  if (!data) return fallback;
  const candidates = [
    data.fullName,
    data.full_name,
    data.displayName,
    data.display_name,
    data.name,
    data.userName,
    data.user_name,
    data.username,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  if (typeof data.email === 'string' && data.email.includes('@')) {
    return data.email.split('@')[0];
  }
  return fallback;
};

const pickUsername = (data) => {
  if (!data) return null;
  const candidates = [data.username, data.user_name, data.userName];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return null;
};

const initialsOf = (name) => {
  if (!name) return '?';
  const parts = String(name).trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || '?';
};

// --- FIRESTORE SERVICE ---
const attendanceService = {
  async getRegistration(uid) {
    try {
      const snap = await getDoc(doc(db, 'attendance_registrations', uid));
      return snap.exists() ? snap.data() : null;
    } catch (e) {
      console.error('getRegistration error:', e);
      return null;
    }
  },

  async saveRegistration(uid, reg) {
    try {
      await setDoc(doc(db, 'attendance_registrations', uid), reg);
      return { success: true };
    } catch (e) {
      console.error('saveRegistration error:', e);
      return { success: false, error: e.message };
    }
  },

  async getTodayRecord(uid) {
    try {
      const id = `${uid}_${getTodayKey()}`;
      const snap = await getDoc(doc(db, 'attendance_records', id));
      return snap.exists() ? snap.data() : null;
    } catch (e) {
      console.error('getTodayRecord error:', e);
      return null;
    }
  },

  async recordAttendance({
    uid,
    userEmail,
    userName,
    userRole,
    username,
    type,
    lat,
    lng,
    distance,
    deviceId,
    address,
    registration,
    biometricType,
  }) {
    try {
      const dateKey = getTodayKey();
      const id = `${uid}_${dateKey}`;

      const patch = {
        userId: uid,
        userEmail: userEmail || '',
        userName: userName || userEmail || 'Unknown',
        username: username || '',
        userRole: userRole || 'user',
        dateKey,
        workAddress: registration?.work_address || '',
        workLat: registration?.work_lat || null,
        workLng: registration?.work_lng || null,
        radius: ALLOWED_RADIUS_METERS,
        [type]: {
          lat,
          lng,
          address: address || '',
          distance,
          deviceId,
          timestamp: new Date().toISOString(),
          withinRange: distance <= ALLOWED_RADIUS_METERS,
          biometric: biometricType || 'unknown',
          biometricVerified: true,
        },
      };

      await setDoc(doc(db, 'attendance_records', id), patch, { merge: true });
      return { success: true };
    } catch (e) {
      console.error('recordAttendance error:', e);
      return { success: false, error: e.message };
    }
  },

  async getAllRecords() {
    try {
      const q = query(
        collection(db, 'attendance_records'),
        orderBy('dateKey', 'desc'),
        limit(ADMIN_QUERY_LIMIT)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (e) {
      console.error('getAllRecords error:', e);
      return [];
    }
  },

  async getUsersByIds(uids) {
    const map = {};
    if (!uids || uids.length === 0) return map;

    const unique = Array.from(new Set(uids.filter(Boolean)));
    const chunks = [];
    for (let i = 0; i < unique.length; i += USERS_CHUNK_SIZE) {
      chunks.push(unique.slice(i, i + USERS_CHUNK_SIZE));
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const q = query(
            collection(db, 'Users'),
            where(documentId(), 'in', chunk)
          );
          const snap = await getDocs(q);
          snap.forEach((d) => {
            map[d.id] = d.data();
          });
        } catch (e) {
          console.error('getUsersByIds chunk error:', e);
        }
      })
    );

    return map;
  },
};

// ==================== SCREEN ====================
export default function AttendanceScreen() {
  const router = useRouter();
  const { user, userRole, userData, loading } = useAuth();

  const userId = user?.uid || user?.id || null;
  const normalizedRole = String(userRole || '').trim().toLowerCase();
  const isAdmin = normalizedRole === 'admin';

  // Tabs
  const [activeTab, setActiveTab] = useState('mine');

  // My-attendance state
  const [screenState, setScreenState] = useState('loading');
  const [registration, setRegistration] = useState(null);
  const [deviceId, setDeviceId] = useState(null);
  const [deviceValid, setDeviceValid] = useState(false);
  const [currentLocation, setCurrentLocation] = useState(null);
  const [currentDistance, setCurrentDistance] = useState(null);
  const [locationError, setLocationError] = useState(null);
  const [isFetchingLocation, setIsFetchingLocation] = useState(false);
  const [todayAttendance, setTodayAttendance] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Biometric state
  const [biometric, setBiometric] = useState({
    hasHardware: false,
    isEnrolled: false,
    hasBiometric: false,
    label: 'Biometric',
  });
  const [biometricReady, setBiometricReady] = useState(false);

  // Admin state
  const [allRecords, setAllRecords] = useState([]);
  const [userProfiles, setUserProfiles] = useState({});
  const [loadingAll, setLoadingAll] = useState(false);
  const [allError, setAllError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  const initializedForRef = useRef(null);
  const initTimeoutRef = useRef(null);

  // --- LOCATION ---
  const fetchCurrentLocation = async () => {
    setIsFetchingLocation(true);
    setLocationError(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationError('Location permission denied. Please enable it in settings.');
        return null;
      }

      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        setLocationError('Location services are disabled. Please enable GPS.');
        return null;
      }

      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const coords = {
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
        accuracy: loc.coords.accuracy,
      };
      setCurrentLocation(coords);
      return coords;
    } catch (error) {
      console.error('Location error:', error);
      setLocationError('Failed to get location. Please try again.');
      return null;
    } finally {
      setIsFetchingLocation(false);
    }
  };

  const reverseGeocode = async (lat, lng) => {
    try {
      const results = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (results && results.length > 0) {
        const r = results[0];
        const parts = [r.name, r.street, r.city, r.region, r.country].filter(Boolean);
        return parts.join(', ') || 'Unknown location';
      }
      return 'Unknown location';
    } catch {
      return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    }
  };

  // --- INITIALIZE ---
  const initialize = useCallback(async (uid) => {
    setScreenState('loading');
    try {
      if (!uid) {
        setScreenState('error');
        setLocationError('User session not found. Please sign in again.');
        return;
      }

      // Biometric capability — cheap and doesn't need user interaction.
      const cap = await getBiometricCapability();
      setBiometric(cap);
      setBiometricReady(true);

      const id = await getDeviceId();
      setDeviceId(id);

      const reg = await attendanceService.getRegistration(uid);
      setRegistration(reg);

      if (reg && reg.device_id) {
        const matches = reg.device_id === id;
        setDeviceValid(matches);
        setScreenState('attendance');

        const today = await attendanceService.getTodayRecord(uid);
        setTodayAttendance(today);

        fetchCurrentLocation();
      } else {
        setScreenState('register');
      }
    } catch (error) {
      console.error('Initialize error:', error);
      setScreenState('error');
      setLocationError('Failed to load attendance data. Please pull to refresh.');
    } finally {
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current);
        initTimeoutRef.current = null;
      }
    }
  }, []);

  // --- INIT EFFECT ---
  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/');
      return;
    }
    if (!userId) {
      setScreenState('error');
      setLocationError('Could not identify user. Please sign in again.');
      return;
    }
    if (initializedForRef.current === userId) return;
    initializedForRef.current = userId;

    if (initTimeoutRef.current) clearTimeout(initTimeoutRef.current);
    initTimeoutRef.current = setTimeout(() => {
      setScreenState((prev) => (prev === 'loading' ? 'error' : prev));
      setLocationError((prev) => prev || 'Loading timed out. Pull to refresh.');
    }, INIT_TIMEOUT_MS);

    initialize(userId);

    return () => {
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current);
        initTimeoutRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, userId]);

  // --- DISTANCE RECALC ---
  useEffect(() => {
    if (currentLocation && registration) {
      const dist = calculateDistance(
        currentLocation.latitude,
        currentLocation.longitude,
        registration.work_lat,
        registration.work_lng
      );
      setCurrentDistance(dist);
    } else {
      setCurrentDistance(null);
    }
  }, [currentLocation, registration]);

  // --- LOAD ADMIN LIST ---
  const loadAllRecords = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingAll(true);
    setAllError(null);
    try {
      const records = await attendanceService.getAllRecords();
      setAllRecords(records);

      const missing = records
        .map((r) => r.userId)
        .filter((uid) => uid && !userProfiles[uid]);

      if (missing.length > 0) {
        const fetched = await attendanceService.getUsersByIds(missing);
        setUserProfiles((prev) => ({ ...prev, ...fetched }));
      }
    } catch (e) {
      setAllError('Failed to load attendance records.');
    } finally {
      setLoadingAll(false);
    }
  }, [isAdmin, userProfiles]);

  useEffect(() => {
    if (isAdmin && activeTab === 'all') {
      loadAllRecords();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, activeTab]);

  // --- REFRESH ---
  const onRefresh = async () => {
    setRefreshing(true);
    if (activeTab === 'all' && isAdmin) {
      await loadAllRecords();
    } else {
      initializedForRef.current = null;
      await initialize(userId);
    }
    setRefreshing(false);
  };

  // --- REGISTER ---
  const handleRegister = async () => {
    if (!userId) {
      Alert.alert('Error', 'User session not found. Please sign in again.');
      return;
    }
    if (!deviceId) {
      Alert.alert('Error', 'Could not identify your device. Please try again.');
      return;
    }

    if (registration && registration.device_id && registration.device_id !== deviceId) {
      Alert.alert(
        'Already Registered',
        `This account is already bound to another device (${shortDeviceId(
          registration.device_id
        )}).\n\nContact the admin to reset your registration before you can register on this device.`
      );
      return;
    }

    // Biometric check during registration too — so the user sets it up correctly
    // BEFORE we bind the device.
    if (BIOMETRIC_POLICY === 'require_biometric') {
      if (!biometric.hasHardware) {
        Alert.alert(
          'Biometric Required',
          'This device has no fingerprint or face recognition hardware. You cannot register attendance from this device. Please use a device with biometrics.'
        );
        return;
      }
      if (!biometric.isEnrolled) {
        Alert.alert(
          'Set Up Biometrics First',
          `Please enroll ${biometric.label} in your device settings before registering. A device PIN is not accepted for attendance.`
        );
        return;
      }

      const bio = await runBiometricCheck(
        biometric,
        `Verify ${biometric.label} to bind this device`
      );
      if (!bio.success) {
        Alert.alert('Verification Failed', bio.error || 'Could not verify biometric.');
        return;
      }
    }

    setIsProcessing(true);
    try {
      const coords = await fetchCurrentLocation();
      if (!coords) {
        Alert.alert(
          'Location Required',
          'We need your location to register your work area. Please enable GPS and try again.'
        );
        setIsProcessing(false);
        return;
      }

      const address = await reverseGeocode(coords.latitude, coords.longitude);

      Alert.alert(
        'Confirm Work Area',
        `Your work location will be set to:\n\n${address}\n\nCoordinates:\n${coords.latitude.toFixed(
          6
        )}, ${coords.longitude.toFixed(6)}\n\nAttendance will be allowed within ${ALLOWED_RADIUS_METERS}m.\n\nThis device (${shortDeviceId(
          deviceId
        )}) will be permanently bound to your account.\n\n${biometric.label} will be required for every check-in/check-out.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => setIsProcessing(false) },
          {
            text: 'Register',
            onPress: async () => {
              const result = await attendanceService.saveRegistration(userId, {
                work_lat: coords.latitude,
                work_lng: coords.longitude,
                work_address: address,
                device_id: deviceId,
                registered_at: new Date().toISOString(),
                biometric_label: biometric.label,
              });
              if (result.success) {
                Alert.alert('Success', 'Work area and device registered!', [
                  { text: 'OK', onPress: () => initialize(userId) },
                ]);
              } else {
                Alert.alert('Error', result.error || 'Failed to save registration.');
              }
              setIsProcessing(false);
            },
          },
        ]
      );
    } catch {
      Alert.alert('Error', 'Registration failed. Please try again.');
      setIsProcessing(false);
    }
  };

  // --- ATTENDANCE (with biometric gate) ---
  const handleAttendance = async (type) => {
    if (!userId) {
      Alert.alert('Error', 'User session not found. Please sign in again.');
      return;
    }
    if (!deviceValid) {
      Alert.alert(
        'Device Mismatch',
        'You can only mark attendance from your registered device.'
      );
      return;
    }

    // ⭐ BIOMETRIC GATE — must pass BEFORE any attendance is recorded.
    // This is what prevents someone leaving their device with a colleague.
    if (BIOMETRIC_POLICY === 'require_biometric') {
      if (!biometric.hasHardware) {
        Alert.alert(
          'Biometric Required',
          'This device has no fingerprint or face recognition hardware. Attendance requires biometric verification.'
        );
        return;
      }
      if (!biometric.isEnrolled) {
        Alert.alert(
          `Set Up ${biometric.label}`,
          `No ${biometric.label} is enrolled on this device. Please enroll it in your device settings first. A device PIN alone is not accepted for attendance.`
        );
        return;
      }
    }

    const bio = await runBiometricCheck(
      biometric,
      type === 'check_in' ? `Verify to check in` : `Verify to check out`
    );

    if (!bio.success) {
      Alert.alert(
        'Verification Failed',
        bio.error || 'Biometric verification failed. Attendance not recorded.'
      );
      return;
    }

    setIsProcessing(true);
    try {
      const coords = await fetchCurrentLocation();
      if (!coords) {
        Alert.alert('Location Error', 'Could not get your current location.');
        setIsProcessing(false);
        return;
      }
      const dist = calculateDistance(
        coords.latitude,
        coords.longitude,
        registration.work_lat,
        registration.work_lng
      );
      if (dist > ALLOWED_RADIUS_METERS) {
        Alert.alert(
          'Out of Range',
          `You are ${Math.round(dist)}m from your work area. Must be within ${ALLOWED_RADIUS_METERS}m.`
        );
        setIsProcessing(false);
        return;
      }
      const address = await reverseGeocode(coords.latitude, coords.longitude);

      const result = await attendanceService.recordAttendance({
        uid: userId,
        userEmail: user?.email || '',
        userName: pickDisplayName(userData, user?.displayName || user?.email || 'Unknown'),
        username: pickUsername(userData) || '',
        userRole: normalizedRole,
        type,
        lat: coords.latitude,
        lng: coords.longitude,
        distance: dist,
        deviceId,
        address,
        registration,
        biometricType: biometric.label,
      });

      if (result.success) {
        const today = await attendanceService.getTodayRecord(userId);
        setTodayAttendance(today);
        Alert.alert(
          'Success',
          `${type === 'check_in' ? 'Check-in' : 'Check-out'} at ${new Date().toLocaleTimeString()}\n${biometric.label} verified ✓\nDistance: ${Math.round(dist)}m`
        );
      } else {
        Alert.alert('Error', result.error || 'Failed to record attendance.');
      }
    } catch {
      Alert.alert('Error', 'An unexpected error occurred.');
    } finally {
      setIsProcessing(false);
    }
  };

  // --- ENRICHED RECORDS ---
  const enrichedRecords = useMemo(() => {
    return allRecords.map((r) => {
      const profile = userProfiles[r.userId] || null;

      const displayName = pickDisplayName(
        profile,
        r.userName || r.userEmail || 'Unknown user'
      );
      const username = pickUsername(profile) || r.username || '';
      const email = profile?.email || r.userEmail || '';
      const role = (profile?.role || r.userRole || 'user').toString().toLowerCase();

      return {
        ...r,
        _displayName: displayName,
        _username: username,
        _email: email,
        _role: role,
        _initials: initialsOf(displayName),
      };
    });
  }, [allRecords, userProfiles]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return enrichedRecords;
    return enrichedRecords.filter((r) => {
      return (
        r._displayName.toLowerCase().includes(q) ||
        (r._username || '').toLowerCase().includes(q) ||
        (r._email || '').toLowerCase().includes(q) ||
        (r._role || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedRecords, searchQuery]);

  // ==================== LOADING ====================
  if (loading || screenState === 'loading') {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563eb" />
          <Text style={styles.loadingText}>Loading attendance...</Text>
          <TouchableOpacity
            style={{ marginTop: 16, paddingVertical: 8, paddingHorizontal: 16 }}
            onPress={() => router.back()}
          >
            <Text style={{ color: '#64748b', fontSize: 12 }}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!user) return null;

  // ==================== ERROR ====================
  if (screenState === 'error') {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <LinearGradient
          colors={['#3b82f6', '#6366f1']}
          style={styles.header}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Feather name="arrow-left" size={22} color="#fff" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Attendance</Text>
            <Text style={styles.headerSub}>Could not load</Text>
          </View>
        </LinearGradient>
        <View style={styles.center}>
          <Feather name="alert-triangle" size={48} color="#ef4444" />
          <Text style={{ marginTop: 12, color: '#0f172a', fontWeight: '700' }}>
            Something went wrong
          </Text>
          <Text
            style={{
              marginTop: 6,
              color: '#64748b',
              textAlign: 'center',
              paddingHorizontal: 32,
            }}
          >
            {locationError || 'Failed to load attendance data.'}
          </Text>
          <TouchableOpacity
            style={[styles.primaryBtn, { marginTop: 24, paddingHorizontal: 32 }]}
            onPress={() => {
              initializedForRef.current = null;
              initialize(userId);
            }}
          >
            <Feather name="refresh-cw" size={18} color="#fff" />
            <Text style={styles.primaryBtnText}>Retry</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.backToDashboardBtn, { marginTop: 12, paddingHorizontal: 32 }]}
            onPress={() => router.back()}
          >
            <Feather name="arrow-left" size={16} color="#2563eb" />
            <Text style={styles.backToDashboardText}>Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ==================== HEADER ====================
  const renderHeader = () => (
    <LinearGradient
      colors={['#3b82f6', '#6366f1']}
      style={styles.header}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
    >
      <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
        <Feather name="arrow-left" size={22} color="#fff" />
      </TouchableOpacity>
      <View style={{ flex: 1 }}>
        <Text style={styles.headerTitle}>
          {screenState === 'register'
            ? 'Register Work Area'
            : activeTab === 'all'
            ? 'All Staff Attendance'
            : 'Attendance'}
        </Text>
        <Text style={styles.headerSub}>
          {screenState === 'register'
            ? 'One-time setup: bind location & device'
            : activeTab === 'all'
            ? `Admin view · radius ${ALLOWED_RADIUS_METERS}m`
            : `Geofenced + biometric check-in / check-out`}
        </Text>
      </View>
    </LinearGradient>
  );

  // ==================== BIOMETRIC STATUS CARD ====================
  const renderBiometricStatus = () => {
    if (!biometricReady) return null;

    let icon = 'shield';
    let color = '#2563eb';
    let title = `Biometric: ${biometric.label}`;
    let body = '';

    if (!biometric.hasHardware) {
      icon = 'alert-triangle';
      color = '#dc2626';
      title = 'No Biometric Hardware';
      body =
        'This device has no fingerprint or face recognition. Attendance cannot be marked from this device.';
    } else if (!biometric.isEnrolled) {
      icon = 'alert-circle';
      color = '#f59e0b';
      title = `Set Up ${biometric.label}`;
      body = `No ${biometric.label} is enrolled on this device. Enroll it in device settings before checking in/out. A device PIN is not accepted.`;
    } else {
      icon = 'check-circle';
      color = '#10b981';
      title = `${biometric.label} Ready`;
      body = `You will be asked to verify ${biometric.label} before every check-in and check-out.`;
    }

    return (
      <View
        style={[
          styles.infoCard,
          {
            backgroundColor: color === '#dc2626' ? '#fef2f2' : color === '#f59e0b' ? '#fffbeb' : '#ecfdf5',
            borderColor: color === '#dc2626' ? '#fecaca' : color === '#f59e0b' ? '#fde68a' : '#a7f3d0',
          },
        ]}
      >
        <Feather name={icon} size={22} color={color} />
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={[styles.infoTitle, { color }]}>{title}</Text>
          <Text style={[styles.infoText, { color: '#475569' }]}>{body}</Text>
        </View>
      </View>
    );
  };

  // ==================== TABS ====================
  const renderTabs = () => {
    if (!isAdmin) return null;
    return (
      <View style={styles.tabsBar}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'mine' && styles.tabActive]}
          onPress={() => setActiveTab('mine')}
          activeOpacity={0.8}
        >
          <Feather
            name="user"
            size={14}
            color={activeTab === 'mine' ? '#2563eb' : '#64748b'}
          />
          <Text
            style={[styles.tabText, activeTab === 'mine' && styles.tabTextActive]}
          >
            My Attendance
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'all' && styles.tabActive]}
          onPress={() => setActiveTab('all')}
          activeOpacity={0.8}
        >
          <Feather
            name="users"
            size={14}
            color={activeTab === 'all' ? '#2563eb' : '#64748b'}
          />
          <Text
            style={[styles.tabText, activeTab === 'all' && styles.tabTextActive]}
          >
            All Staff
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  // ==================== ADMIN: ALL RECORDS ====================
  if (isAdmin && activeTab === 'all') {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        {renderHeader()}
        {renderTabs()}
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          }
        >
          <View style={styles.searchWrap}>
            <Feather name="search" size={16} color="#94a3b8" />
            <TextInput
              style={styles.searchInput}
              placeholder="Search by name, username, email, role…"
              placeholderTextColor="#94a3b8"
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Feather name="x" size={16} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </View>

          {loadingAll ? (
            <View style={[styles.center, { paddingVertical: 40 }]}>
              <ActivityIndicator size="large" color="#2563eb" />
              <Text style={styles.loadingText}>Loading staff records…</Text>
            </View>
          ) : allError ? (
            <View style={styles.emptyState}>
              <Feather name="alert-circle" size={44} color="#ef4444" />
              <Text style={styles.emptyText}>{allError}</Text>
              <TouchableOpacity
                style={[styles.primaryBtn, { marginTop: 12, paddingHorizontal: 24 }]}
                onPress={loadAllRecords}
              >
                <Feather name="refresh-cw" size={16} color="#fff" />
                <Text style={styles.primaryBtnText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : filteredRecords.length === 0 ? (
            <View style={styles.emptyState}>
              <Feather name="inbox" size={44} color="#cbd5e1" />
              <Text style={styles.emptyText}>
                {searchQuery ? 'No matching staff found' : 'No attendance records yet'}
              </Text>
            </View>
          ) : (
            <>
              <View style={styles.adminSummaryRow}>
                <View style={styles.adminSummaryCard}>
                  <Text style={styles.adminSummaryValue}>{filteredRecords.length}</Text>
                  <Text style={styles.adminSummaryLabel}>Records</Text>
                </View>
                <View style={styles.adminSummaryCard}>
                  <Text style={styles.adminSummaryValue}>
                    {new Set(filteredRecords.map((r) => r.userId)).size}
                  </Text>
                  <Text style={styles.adminSummaryLabel}>Staff</Text>
                </View>
                <View style={styles.adminSummaryCard}>
                  <Text style={styles.adminSummaryValue}>
                    {filteredRecords.filter((r) => r.check_in).length}
                  </Text>
                  <Text style={styles.adminSummaryLabel}>Check-Ins</Text>
                </View>
              </View>

              {filteredRecords.map((r) => (
                <AdminRecordCard key={r.id} record={r} />
              ))}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ==================== USER: REGISTRATION ====================
  if (screenState === 'register') {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        {renderHeader()}
        {renderTabs()}
        <ScrollView
          contentContainerStyle={{ padding: 16 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          }
        >
          <View style={styles.infoCard}>
            <Feather name="shield" size={22} color="#2563eb" />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.infoTitle}>One-Time Setup Required</Text>
              <Text style={styles.infoText}>
                Your device will be bound to this account and your current GPS location
                becomes your work area. You must be within{' '}
                <Text style={{ fontWeight: '700' }}>{ALLOWED_RADIUS_METERS} meters</Text>{' '}
                to mark attendance. You will also be required to verify{' '}
                <Text style={{ fontWeight: '700' }}>{biometric.label}</Text> before every
                check-in/check-out.
              </Text>
            </View>
          </View>

          {renderBiometricStatus()}

          <View style={styles.statusCard}>
            <View style={styles.statusRow}>
              <Feather name="smartphone" size={20} color="#0f172a" />
              <Text style={styles.statusLabel}>Device Binding</Text>
            </View>
            <Text style={styles.detailText}>
              {deviceId
                ? `Device ID: ${deviceId.substring(0, 16)}${deviceId.length > 16 ? '…' : ''}`
                : 'Unable to detect device'}
            </Text>
            <Text style={styles.hintText}>
              This device will be permanently locked to your account. You will NOT be able
              to check in/out from any other device.
            </Text>
          </View>

          <View style={styles.statusCard}>
            <View style={styles.statusRow}>
              <Feather name="map-pin" size={20} color="#0f172a" />
              <Text style={styles.statusLabel}>Work Area Location</Text>
            </View>
            {isFetchingLocation ? (
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}
              >
                <ActivityIndicator size="small" color="#2563eb" />
                <Text style={styles.detailText}>Fetching GPS coordinates...</Text>
              </View>
            ) : currentLocation ? (
              <>
                <Text style={styles.detailText}>
                  Lat: {currentLocation.latitude.toFixed(6)}
                </Text>
                <Text style={styles.detailText}>
                  Lng: {currentLocation.longitude.toFixed(6)}
                </Text>
                <Text style={styles.detailText}>
                  Accuracy: ±{Math.round(currentLocation.accuracy || 0)}m
                </Text>
              </>
            ) : (
              <Text style={styles.detailText}>
                {locationError || 'Tap "Fetch Current Location" to get coordinates'}
              </Text>
            )}
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={fetchCurrentLocation}
              disabled={isFetchingLocation}
            >
              <Feather name="refresh-cw" size={14} color="#2563eb" />
              <Text style={styles.secondaryBtnText}>Fetch Current Location</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.primaryBtn, (isProcessing || !deviceId) && styles.btnDisabled]}
            onPress={handleRegister}
            disabled={isProcessing || !deviceId}
            activeOpacity={0.85}
          >
            {isProcessing ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Feather name="check-circle" size={20} color="#fff" />
                <Text style={styles.primaryBtnText}>Register Work Area & Device</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.backToDashboardBtn} onPress={() => router.back()}>
            <Feather name="arrow-left" size={16} color="#2563eb" />
            <Text style={styles.backToDashboardText}>Back to Dashboard</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ==================== USER: ATTENDANCE ====================
  const isCheckedIn = !!todayAttendance?.check_in;
  const isCheckedOut = !!todayAttendance?.check_out;
  const hasLocation = currentDistance !== null;
  const withinRange = hasLocation && currentDistance <= ALLOWED_RADIUS_METERS;
  const biometricUsable = biometric.hasHardware && biometric.isEnrolled;
  const canCheckIn = deviceValid && withinRange && !isCheckedIn && biometricUsable;
  const canCheckOut =
    deviceValid && withinRange && isCheckedIn && !isCheckedOut && biometricUsable;

  const checkInReason = (() => {
    if (!deviceValid) return 'Device not registered for this account';
    if (!biometric.hasHardware) return 'No biometric hardware on this device';
    if (!biometric.isEnrolled) return `Enroll ${biometric.label} in device settings`;
    if (!hasLocation) return 'Waiting for location…';
    if (!withinRange)
      return `You are ${Math.round(currentDistance)}m away — move within ${ALLOWED_RADIUS_METERS}m`;
    if (isCheckedIn) return 'Already checked in today';
    return null;
  })();

  const checkOutReason = (() => {
    if (!deviceValid) return 'Device not registered for this account';
    if (!biometric.hasHardware) return 'No biometric hardware on this device';
    if (!biometric.isEnrolled) return `Enroll ${biometric.label} in device settings`;
    if (!hasLocation) return 'Waiting for location…';
    if (!withinRange)
      return `You are ${Math.round(currentDistance)}m away — move within ${ALLOWED_RADIUS_METERS}m`;
    if (!isCheckedIn) return 'Check in first';
    if (isCheckedOut) return 'Already checked out today';
    return null;
  })();

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      {renderHeader()}
      {renderTabs()}
      <ScrollView
        contentContainerStyle={{ padding: 16 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        {!deviceValid && (
          <View style={[styles.infoCard, styles.dangerCard]}>
            <Feather name="alert-triangle" size={22} color="#dc2626" />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={[styles.infoTitle, { color: '#991b1b' }]}>
                Device Mismatch — Attendance Blocked
              </Text>
              <Text style={[styles.infoText, { color: '#7f1d1d' }]}>
                This account is bound to a different device (
                {shortDeviceId(registration?.device_id)}). You are on{' '}
                {shortDeviceId(deviceId)}. You cannot check in/out from this device.
                Contact admin to reset your registration if you've changed phones.
              </Text>
            </View>
          </View>
        )}

        {renderBiometricStatus()}

        <View style={styles.infoCard}>
          <Feather name="briefcase" size={20} color="#2563eb" />
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={styles.infoTitle}>Registered Work Area</Text>
            <Text style={styles.infoText}>{registration?.work_address || 'N/A'}</Text>
            <Text style={styles.coordsSmall}>
              {registration?.work_lat?.toFixed(6)},{' '}
              {registration?.work_lng?.toFixed(6)} · radius {ALLOWED_RADIUS_METERS}m
            </Text>
          </View>
        </View>

        <View style={styles.statusCard}>
          <View style={styles.statusRow}>
            <Feather
              name={!hasLocation ? 'loader' : withinRange ? 'check-circle' : 'x-circle'}
              size={24}
              color={!hasLocation ? '#94a3b8' : withinRange ? '#10b981' : '#ef4444'}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.statusLabel}>
                {isFetchingLocation
                  ? 'Fetching location...'
                  : !hasLocation
                  ? 'Location not available'
                  : withinRange
                  ? 'Within Work Area'
                  : 'Outside Work Area'}
              </Text>
              {hasLocation && (
                <Text
                  style={[
                    styles.distanceText,
                    { color: withinRange ? '#10b981' : '#ef4444', fontWeight: '700' },
                  ]}
                >
                  Distance: {Math.round(currentDistance)}m / {ALLOWED_RADIUS_METERS}m{' '}
                  {withinRange ? '✓' : '✗'}
                </Text>
              )}
            </View>
            <TouchableOpacity onPress={fetchCurrentLocation} disabled={isFetchingLocation}>
              <Feather name="refresh-cw" size={18} color="#2563eb" />
            </TouchableOpacity>
          </View>
          {locationError && <Text style={styles.errorText}>{locationError}</Text>}
          {currentLocation && (
            <Text style={styles.coordsSmall}>
              Current: {currentLocation.latitude.toFixed(5)},{' '}
              {currentLocation.longitude.toFixed(5)} (±
              {Math.round(currentLocation.accuracy || 0)}m)
            </Text>
          )}
        </View>

        <View style={styles.statusCard}>
          <View style={styles.statusRow}>
            <Feather name="calendar" size={20} color="#0f172a" />
            <Text style={styles.statusLabel}>Today's Attendance</Text>
          </View>
          <View style={styles.summaryRow}>
            <View style={styles.summaryItem}>
              <Feather name="log-in" size={18} color={isCheckedIn ? '#10b981' : '#94a3b8'} />
              <Text style={styles.summaryLabel}>Check-In</Text>
              <Text style={[styles.summaryValue, isCheckedIn && { color: '#10b981' }]}>
                {isCheckedIn ? fmtTime(todayAttendance.check_in.timestamp) : '—'}
              </Text>
              {isCheckedIn && (
                <Text style={styles.summarySub}>
                  {Math.round(todayAttendance.check_in.distance)}m from area
                </Text>
              )}
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryItem}>
              <Feather
                name="log-out"
                size={18}
                color={isCheckedOut ? '#f59e0b' : '#94a3b8'}
              />
              <Text style={styles.summaryLabel}>Check-Out</Text>
              <Text style={[styles.summaryValue, isCheckedOut && { color: '#f59e0b' }]}>
                {isCheckedOut ? fmtTime(todayAttendance.check_out.timestamp) : '—'}
              </Text>
              {isCheckedOut && (
                <Text style={styles.summarySub}>
                  {Math.round(todayAttendance.check_out.distance)}m from area
                </Text>
              )}
            </View>
          </View>
        </View>

        {!withinRange && hasLocation && deviceValid && (
          <View style={styles.warningBanner}>
            <Feather name="map-pin" size={18} color="#92400e" />
            <Text style={styles.warningText}>
              You are {Math.round(currentDistance)}m from your work area. Move within{' '}
              <Text style={{ fontWeight: '800' }}>{ALLOWED_RADIUS_METERS}m</Text> to unlock
              attendance.
            </Text>
          </View>
        )}

        <View style={styles.actionRow}>
          <View style={{ flex: 1 }}>
            <TouchableOpacity
              style={[
                styles.actionBtn,
                canCheckIn
                  ? { backgroundColor: '#10b981' }
                  : { backgroundColor: '#e2e8f0', opacity: 0.85 },
              ]}
              onPress={() => handleAttendance('check_in')}
              disabled={!canCheckIn || isProcessing}
              activeOpacity={0.85}
            >
              {isProcessing ? (
                <ActivityIndicator color={canCheckIn ? '#fff' : '#94a3b8'} />
              ) : (
                <>
                  <Feather
                    name="log-in"
                    size={20}
                    color={canCheckIn ? '#fff' : '#94a3b8'}
                  />
                  <Text
                    style={[
                      styles.actionBtnText,
                      { color: canCheckIn ? '#fff' : '#94a3b8' },
                    ]}
                  >
                    Check In
                  </Text>
                </>
              )}
            </TouchableOpacity>
            {checkInReason && (
              <Text style={styles.disabledReason} numberOfLines={2}>
                {checkInReason}
              </Text>
            )}
          </View>

          <View style={{ flex: 1 }}>
            <TouchableOpacity
              style={[
                styles.actionBtn,
                canCheckOut
                  ? { backgroundColor: '#f59e0b' }
                  : { backgroundColor: '#e2e8f0', opacity: 0.85 },
              ]}
              onPress={() => handleAttendance('check_out')}
              disabled={!canCheckOut || isProcessing}
              activeOpacity={0.85}
            >
              {isProcessing ? (
                <ActivityIndicator color={canCheckOut ? '#fff' : '#94a3b8'} />
              ) : (
                <>
                  <Feather
                    name="log-out"
                    size={20}
                    color={canCheckOut ? '#fff' : '#94a3b8'}
                  />
                  <Text
                    style={[
                      styles.actionBtnText,
                      { color: canCheckOut ? '#fff' : '#94a3b8' },
                    ]}
                  >
                    Check Out
                  </Text>
                </>
              )}
            </TouchableOpacity>
            {checkOutReason && (
              <Text style={styles.disabledReason} numberOfLines={2}>
                {checkOutReason}
              </Text>
            )}
          </View>
        </View>

        <TouchableOpacity style={styles.backToDashboardBtn} onPress={() => router.back()}>
          <Feather name="arrow-left" size={16} color="#2563eb" />
          <Text style={styles.backToDashboardText}>Back to Dashboard</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

// ==================== ADMIN RECORD CARD ====================
function AdminRecordCard({ record }) {
  const inRange = (d) => d != null && d <= (record.radius || ALLOWED_RADIUS_METERS);
  const displayName = record._displayName || record.userName || 'Unknown user';
  const username = record._username || '';
  const email = record._email || record.userEmail || '';
  const role = record._role || 'user';
  const initials = record._initials || initialsOf(displayName);

  const roleBg =
    role === 'admin'
      ? '#dbeafe'
      : role === 'warehouse'
      ? '#f3e8ff'
      : role === 'kilimani' || role === 'imenti'
      ? '#fef3c7'
      : '#dcfce7';
  const roleFg =
    role === 'admin'
      ? '#1e40af'
      : role === 'warehouse'
      ? '#6b21a8'
      : role === 'kilimani' || role === 'imenti'
      ? '#92400e'
      : '#166534';

  const bioLabel = (entry) =>
    entry?.biometricVerified ? (entry.biometric || 'Verified') : 'Unverified';

  return (
    <View style={styles.recordCard}>
      <View style={styles.recordHeader}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.recordName} numberOfLines={1}>
            {displayName}
          </Text>
          {username ? (
            <Text style={styles.recordUsername} numberOfLines={1}>
              @{username}
            </Text>
          ) : null}
          {email ? (
            <Text style={styles.recordEmail} numberOfLines={1}>
              {email}
            </Text>
          ) : null}
        </View>
        <View style={[styles.roleBadge, { backgroundColor: roleBg }]}>
          <Text style={[styles.roleBadgeText, { color: roleFg }]}>
            {role.toUpperCase()}
          </Text>
        </View>
      </View>

      <View style={styles.recordDateRow}>
        <Feather name="calendar" size={12} color="#64748b" />
        <Text style={styles.recordDateText}>{fmtDatePretty(record.dateKey)}</Text>
      </View>

      <View style={styles.recordSection}>
        <View style={styles.recordSectionHeader}>
          <Feather name="log-in" size={14} color="#10b981" />
          <Text style={styles.recordSectionLabel}>Check-In</Text>
          {record.check_in ? (
            <View
              style={[
                styles.pill,
                {
                  backgroundColor: inRange(record.check_in.distance)
                    ? '#dcfce7'
                    : '#fee2e2',
                },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  {
                    color: inRange(record.check_in.distance) ? '#166534' : '#991b1b',
                  },
                ]}
              >
                {Math.round(record.check_in.distance)}m /{' '}
                {record.radius || ALLOWED_RADIUS_METERS}m{' '}
                {inRange(record.check_in.distance) ? '✓' : '✗'}
              </Text>
            </View>
          ) : null}
        </View>
        {record.check_in ? (
          <>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Time: </Text>
              {fmtTime(record.check_in.timestamp)}
            </Text>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Verified: </Text>
              {bioLabel(record.check_in)}
            </Text>
            <Text style={styles.recordLine} numberOfLines={2}>
              <Text style={styles.recordLineLabel}>Location: </Text>
              {record.check_in.address || '—'}
            </Text>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Coords: </Text>
              {record.check_in.lat?.toFixed(5)}, {record.check_in.lng?.toFixed(5)}
            </Text>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Device: </Text>
              {shortDeviceId(record.check_in.deviceId)}
            </Text>
          </>
        ) : (
          <Text style={styles.recordMissing}>— not checked in —</Text>
        )}
      </View>

      <View style={styles.recordSection}>
        <View style={styles.recordSectionHeader}>
          <Feather name="log-out" size={14} color="#f59e0b" />
          <Text style={styles.recordSectionLabel}>Check-Out</Text>
          {record.check_out ? (
            <View
              style={[
                styles.pill,
                {
                  backgroundColor: inRange(record.check_out.distance)
                    ? '#dcfce7'
                    : '#fee2e2',
                },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  {
                    color: inRange(record.check_out.distance) ? '#166534' : '#991b1b',
                  },
                ]}
              >
                {Math.round(record.check_out.distance)}m /{' '}
                {record.radius || ALLOWED_RADIUS_METERS}m{' '}
                {inRange(record.check_out.distance) ? '✓' : '✗'}
              </Text>
            </View>
          ) : null}
        </View>
        {record.check_out ? (
          <>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Time: </Text>
              {fmtTime(record.check_out.timestamp)}
            </Text>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Verified: </Text>
              {bioLabel(record.check_out)}
            </Text>
            <Text style={styles.recordLine} numberOfLines={2}>
              <Text style={styles.recordLineLabel}>Location: </Text>
              {record.check_out.address || '—'}
            </Text>
            <Text style={styles.recordLine}>
              <Text style={styles.recordLineLabel}>Coords: </Text>
              {record.check_out.lat?.toFixed(5)}, {record.check_out.lng?.toFixed(5)}
            </Text>
          </>
        ) : (
          <Text style={styles.recordMissing}>— not checked out —</Text>
        )}
      </View>

      <View style={styles.workAreaRow}>
        <Feather name="briefcase" size={12} color="#64748b" />
        <Text style={styles.workAreaText} numberOfLines={2}>
          <Text style={styles.recordLineLabel}>Work area: </Text>
          {record.workAddress || '—'} ({record.workLat?.toFixed(4)},{' '}
          {record.workLng?.toFixed(4)})
        </Text>
      </View>
    </View>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  loadingText: { marginTop: 12, color: '#64748b', fontSize: 13 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#fff' },
  headerSub: { fontSize: 11, color: 'rgba(219,234,254,0.9)', marginTop: 2 },

  // Tabs
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#f1f5f9',
  },
  tabActive: { backgroundColor: '#dbeafe' },
  tabText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  tabTextActive: { color: '#2563eb' },

  // Search
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0f172a',
    padding: 0,
  },

  // Info / status cards
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#dbeafe',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  dangerCard: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  infoTitle: { fontSize: 13, fontWeight: '700', color: '#1e40af', marginBottom: 4 },
  infoText: { fontSize: 12, color: '#475569', lineHeight: 17 },

  statusCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusLabel: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  distanceText: { fontSize: 12, color: '#64748b', marginTop: 4 },
  detailText: { fontSize: 13, color: '#475569', marginTop: 8 },
  hintText: { fontSize: 11, color: '#94a3b8', marginTop: 6, fontStyle: 'italic' },
  coordsSmall: { fontSize: 11, color: '#94a3b8', marginTop: 4 },

  summaryRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  summaryItem: { flex: 1, alignItems: 'center', gap: 4 },
  summaryDivider: { width: 1, height: 46, backgroundColor: '#e2e8f0' },
  summaryLabel: { fontSize: 11, color: '#64748b', marginTop: 4 },
  summaryValue: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  summarySub: { fontSize: 10, color: '#94a3b8', marginTop: 2 },

  actionRow: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 16,
  },
  actionBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  disabledReason: {
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 6,
    textAlign: 'center',
    paddingHorizontal: 4,
    lineHeight: 13,
  },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#2563eb',
    borderRadius: 12,
    paddingVertical: 16,
    marginBottom: 12,
  },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  btnDisabled: { backgroundColor: '#93c5fd' },

  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#dbeafe',
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 12,
  },
  secondaryBtnText: { color: '#2563eb', fontSize: 13, fontWeight: '700' },

  errorText: { color: '#ef4444', fontSize: 12, marginTop: 8 },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
  },
  warningText: { flex: 1, color: '#92400e', fontSize: 12, lineHeight: 17 },

  backToDashboardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#dbeafe',
    borderRadius: 12,
    paddingVertical: 13,
    marginTop: 8,
  },
  backToDashboardText: { color: '#2563eb', fontSize: 14, fontWeight: '700' },

  // Admin view
  adminSummaryRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  adminSummaryCard: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  adminSummaryValue: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  adminSummaryLabel: { fontSize: 10, color: '#64748b', marginTop: 2, fontWeight: '600' },

  emptyState: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  emptyText: { fontSize: 13, color: '#94a3b8', marginTop: 10, textAlign: 'center' },

  recordCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  recordHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 8,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#dbeafe',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: { fontSize: 14, fontWeight: '800', color: '#1e40af' },
  recordName: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  recordUsername: { fontSize: 11, color: '#2563eb', fontWeight: '600', marginTop: 1 },
  recordEmail: { fontSize: 11, color: '#64748b', marginTop: 1 },
  roleBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, marginLeft: 6 },
  roleBadgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },
  recordDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 8,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  recordDateText: { fontSize: 12, color: '#64748b', fontWeight: '600' },
  recordSection: { marginBottom: 8 },
  recordSectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  recordSectionLabel: { flex: 1, fontSize: 12, fontWeight: '700', color: '#334155' },
  recordLine: { fontSize: 11, color: '#475569', marginTop: 3, lineHeight: 15 },
  recordLineLabel: { fontWeight: '700', color: '#64748b' },
  recordMissing: { fontSize: 11, color: '#cbd5e1', fontStyle: 'italic' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  pillText: { fontSize: 10, fontWeight: '700' },
  workAreaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingTop: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  workAreaText: { flex: 1, fontSize: 11, color: '#64748b', lineHeight: 15 },
});