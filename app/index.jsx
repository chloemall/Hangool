 // app/index.jsx
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Image,
  SafeAreaView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { useAuth } from '../context/AuthContext';

const ADMIN_EMAIL = 'admintrendydesignerwear@gmail.com';
const ADMIN_PASSWORD = 'Trendydesigner@2026';

const LOGO_URL =
  'https://firebasestorage.googleapis.com/v0/b/onward-aeca1.firebasestorage.app/o/logo_tredy-removebg-preview.png?alt=media&token=17d08a0d-7fba-4586-8635-65e8278edb76';
const LEFT_BG =
  'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTQxHCPO7srqMLPdheU2FsTTVSX0HaNHTrRIw&s';

// ==================== REUSABLE INPUT ====================
const FormInput = ({
  icon,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  keyboardType,
  autoCapitalize = 'none',
  rightIcon,
  onRightPress,
}) => (
  <View style={styles.inputWrapper}>
    <Feather name={icon} size={18} color="#94a3b8" style={styles.inputIcon} />
    <TextInput
      style={styles.input}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#94a3b8"
      secureTextEntry={secureTextEntry}
      keyboardType={keyboardType}
      autoCapitalize={autoCapitalize}
      autoCorrect={false}
    />
    {rightIcon && (
      <TouchableOpacity onPress={onRightPress} style={styles.rightIconBtn}>
        <Feather name={rightIcon} size={18} color="#64748b" />
      </TouchableOpacity>
    )}
  </View>
);

const ErrorBox = ({ message }) => {
  if (!message) return null;
  return (
    <View style={styles.errorBox}>
      <Feather name="alert-circle" size={16} color="#dc2626" />
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
};

// ==================== ROLE PICKER ====================
const RolePicker = ({ role, setRole }) => {
  const [open, setOpen] = useState(false);
  const roles = [
    { value: 'admin', label: 'Admin' },
    { value: 'kilimani', label: 'Kilimani' },
    { value: 'imenti', label: 'Imenti' },
    { value: 'warehouse', label: 'Warehouse' },
  ];
  const selected = roles.find((r) => r.value === role);

  return (
    <>
      <TouchableOpacity
        style={styles.inputWrapper}
        onPress={() => setOpen(true)}
        activeOpacity={0.7}
      >
        <Feather name="user" size={18} color="#94a3b8" style={styles.inputIcon} />
        <Text
          style={[
            styles.input,
            { paddingVertical: 14, color: selected ? '#1e293b' : '#94a3b8' },
          ]}
        >
          {selected ? selected.label : 'Select role'}
        </Text>
        <Feather name="chevron-down" size={18} color="#94a3b8" />
      </TouchableOpacity>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setOpen(false)}
        >
          <View style={styles.pickerModal}>
            <Text style={styles.pickerModalTitle}>Select Role</Text>
            {roles.map((r) => (
              <TouchableOpacity
                key={r.value}
                style={[
                  styles.pickerOption,
                  role === r.value && styles.pickerOptionActive,
                ]}
                onPress={() => {
                  setRole(r.value);
                  setOpen(false);
                }}
              >
                <Text
                  style={[
                    styles.pickerOptionText,
                    role === r.value && styles.pickerOptionTextActive,
                  ]}
                >
                  {r.label}
                </Text>
                {role === r.value && (
                  <Feather name="check" size={18} color="#667eea" />
                )}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
};

// ==================== LOGIN FORM ====================
const LoginForm = ({
  email,
  setEmail,
  password,
  setPassword,
  showPassword,
  setShowPassword,
  error,
  loading,
  onSubmit,
  onToggleMode,
  onForgotPassword,
}) => (
  <View style={styles.formContainer}>
    <View style={styles.formHeader}>
      <Text style={styles.formTitle}>Welcome Back</Text>
      <Text style={styles.formSubtitle}>Sign in to your admin account</Text>
    </View>

    <ErrorBox message={error} />

    <View style={{ gap: 14 }}>
      <View>
        <Text style={styles.label}>Email Address</Text>
        <FormInput
          icon="mail"
          value={email}
          onChangeText={setEmail}
          placeholder="admin@pos.com"
          keyboardType="email-address"
        />
      </View>

      <View>
        <Text style={styles.label}>Password</Text>
        <FormInput
          icon="lock"
          value={password}
          onChangeText={setPassword}
          placeholder="••••••••"
          secureTextEntry={!showPassword}
          rightIcon={showPassword ? 'eye-off' : 'eye'}
          onRightPress={() => setShowPassword(!showPassword)}
        />
      </View>

      <TouchableOpacity
        onPress={onSubmit}
        disabled={loading}
        activeOpacity={0.85}
        style={{ marginTop: 8 }}
      >
        <LinearGradient
          colors={['#2563eb', '#4f46e5']}
          style={[styles.primaryButton, loading && { opacity: 0.7 }]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          {loading ? (
            <View style={styles.btnLoadingRow}>
              <ActivityIndicator size="small" color="#fff" />
              <Text style={styles.primaryButtonText}>Authenticating...</Text>
            </View>
          ) : (
            <Text style={styles.primaryButtonText}>Access Dashboard</Text>
          )}
        </LinearGradient>
      </TouchableOpacity>
    </View>

    <View style={styles.linkGroup}>
      <TouchableOpacity onPress={onForgotPassword}>
        <Text style={styles.linkText}>Forgot Password?</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={onToggleMode}>
        <Text style={styles.linkText}>
          Don't have an account?{' '}
          <Text style={styles.linkUnderline}>Sign up</Text>
        </Text>
      </TouchableOpacity>
    </View>

    <View style={styles.securityNote}>
      <Feather name="shield" size={14} color="#22c55e" />
      <Text style={styles.securityNoteText}>
        This POS dashboard is strictly private. All access is logged and monitored.
      </Text>
    </View>
  </View>
);

// ==================== SIGN UP FORM ====================
const SignUpForm = ({
  email,
  setEmail,
  password,
  setPassword,
  confirmPassword,
  setConfirmPassword,
  role,
  setRole,
  city,
  setCity,
  showPassword,
  setShowPassword,
  error,
  loading,
  onSubmit,
  onToggleMode,
}) => (
  <View style={styles.formContainer}>
    <View style={styles.formHeader}>
      <Text style={styles.formTitle}>Create Account</Text>
      <Text style={styles.formSubtitle}>Register for admin access</Text>
    </View>

    <ErrorBox message={error} />

    <View style={{ gap: 14 }}>
      <View>
        <Text style={styles.label}>Email Address</Text>
        <FormInput
          icon="mail"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
        />
      </View>

      <View>
        <Text style={styles.label}>Password</Text>
        <FormInput
          icon="lock"
          value={password}
          onChangeText={setPassword}
          placeholder="••••••••"
          secureTextEntry={!showPassword}
          rightIcon={showPassword ? 'eye-off' : 'eye'}
          onRightPress={() => setShowPassword(!showPassword)}
        />
      </View>

      <View>
        <Text style={styles.label}>Confirm Password</Text>
        <FormInput
          icon="check-circle"
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          placeholder="••••••••"
          secureTextEntry={!showPassword}
        />
      </View>

      <View>
        <Text style={styles.label}>Role</Text>
        <RolePicker role={role} setRole={setRole} />
      </View>

      <View>
        <Text style={styles.label}>City</Text>
        <FormInput
          icon="map-pin"
          value={city}
          onChangeText={setCity}
          placeholder="Nairobi"
          autoCapitalize="words"
        />
      </View>

      <TouchableOpacity
        onPress={onSubmit}
        disabled={loading}
        activeOpacity={0.85}
        style={{ marginTop: 8 }}
      >
        <LinearGradient
          colors={['#16a34a', '#0d9488']}
          style={[styles.primaryButton, loading && { opacity: 0.7 }]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          {loading ? (
            <View style={styles.btnLoadingRow}>
              <ActivityIndicator size="small" color="#fff" />
              <Text style={styles.primaryButtonText}>Creating account...</Text>
            </View>
          ) : (
            <Text style={styles.primaryButtonText}>Sign Up</Text>
          )}
        </LinearGradient>
      </TouchableOpacity>
    </View>

    <View style={[styles.linkGroup, { alignItems: 'center' }]}>
      <TouchableOpacity onPress={onToggleMode}>
        <Text style={styles.linkText}>
          Already have an account?{' '}
          <Text style={styles.linkUnderline}>Sign in</Text>
        </Text>
      </TouchableOpacity>
    </View>
  </View>
);

// ==================== ADMIN AUTH MODAL ====================
const AdminAuthModal = ({ isOpen, onClose, onVerify, error, loading }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  if (!isOpen) return null;

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalOverlay}
      >
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleRow}>
              <Feather name="shield" size={22} color="#2563eb" />
              <Text style={styles.modalTitle}>Admin Verification</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.modalCloseBtn}>
              <Feather name="x" size={20} color="#64748b" />
            </TouchableOpacity>
          </View>

          <Text style={styles.modalDescription}>
            To create new user accounts, you must first verify your admin credentials.
          </Text>

          <ErrorBox message={error} />

          <View style={{ gap: 14, marginTop: 8 }}>
            <View>
              <Text style={styles.label}>Admin Email</Text>
              <FormInput
                icon="mail"
                value={email}
                onChangeText={setEmail}
                placeholder="admin@pos.com"
                keyboardType="email-address"
              />
            </View>
            <View>
              <Text style={styles.label}>Admin Password</Text>
              <FormInput
                icon="lock"
                value={password}
                onChangeText={setPassword}
                placeholder="••••••••"
                secureTextEntry={!showPassword}
                rightIcon={showPassword ? 'eye-off' : 'eye'}
                onRightPress={() => setShowPassword(!showPassword)}
              />
            </View>

            <TouchableOpacity
              onPress={() => onVerify(email, password)}
              disabled={loading}
              activeOpacity={0.85}
              style={{ marginTop: 4 }}
            >
              <View style={[styles.blueButton, loading && { opacity: 0.7 }]}>
                {loading ? (
                  <View style={styles.btnLoadingRow}>
                    <ActivityIndicator size="small" color="#fff" />
                    <Text style={styles.primaryButtonText}>Verifying...</Text>
                  </View>
                ) : (
                  <Text style={styles.primaryButtonText}>Verify & Continue</Text>
                )}
              </View>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

// ==================== FORGOT PASSWORD MODAL ====================
const ForgotPasswordModal = ({ isOpen, onClose, onSubmit, error, loading, success }) => {
  const [email, setEmail] = useState('');
  if (!isOpen) return null;

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalOverlay}
      >
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleRow}>
              <Feather name="key" size={22} color="#2563eb" />
              <Text style={styles.modalTitle}>Reset Password</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.modalCloseBtn}>
              <Feather name="x" size={20} color="#64748b" />
            </TouchableOpacity>
          </View>

          {success ? (
            <View style={styles.successBlock}>
              <Feather name="check-circle" size={48} color="#22c55e" />
              <Text style={styles.successTitle}>Password reset email sent!</Text>
              <Text style={styles.successText}>
                Check your inbox (and spam folder) for a link to reset your password.
              </Text>
              <TouchableOpacity
                onPress={onClose}
                style={[styles.blueButton, { marginTop: 20, paddingHorizontal: 24 }]}
              >
                <Text style={styles.primaryButtonText}>Close</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <Text style={styles.modalDescription}>
                Enter the email associated with your account and we'll send you a reset link.
              </Text>
              <ErrorBox message={error} />
              <View style={{ gap: 14, marginTop: 8 }}>
                <View>
                  <Text style={styles.label}>Email Address</Text>
                  <FormInput
                    icon="mail"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                  />
                </View>
                <TouchableOpacity
                  onPress={() => onSubmit(email)}
                  disabled={loading}
                  activeOpacity={0.85}
                  style={{ marginTop: 4 }}
                >
                  <View style={[styles.blueButton, loading && { opacity: 0.7 }]}>
                    {loading ? (
                      <View style={styles.btnLoadingRow}>
                        <ActivityIndicator size="small" color="#fff" />
                        <Text style={styles.primaryButtonText}>Sending...</Text>
                      </View>
                    ) : (
                      <Text style={styles.primaryButtonText}>Send Reset Link</Text>
                    )}
                  </View>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

// ==================== HERO / BRANDING ====================
const BrandingHero = () => (
  <View style={styles.hero}>
    <Image source={{ uri: LEFT_BG }} style={StyleSheet.absoluteFill} resizeMode="cover" />
    <LinearGradient
      colors={['rgba(15,23,42,0.7)', 'rgba(15,23,42,0.95)']}
      style={StyleSheet.absoluteFill}
    />
    <View style={styles.heroContent}>
      <View style={styles.brandRow}>
        <Image source={{ uri: LOGO_URL }} style={styles.logo} />
        <View style={{ marginLeft: 12 }}>
          <Text style={styles.brandName}>Tredy Designer Wear</Text>
          <Text style={styles.brandSubtitle}>Complete POS Solution</Text>
        </View>
      </View>
      <Text style={styles.heroTitle}>
        Manage Your Business{'\n'}
        <Text style={styles.heroAccent}>Effortlessly</Text>
      </Text>
    </View>
  </View>
);

// ==================== MAIN LOGIN ====================
export default function Login() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  // ⭐ FIX #1: redirect away from login if already authenticated
  useEffect(() => {
    if (!authLoading && user) {
      router.replace('/(tabs)/dashboard');
    }
  }, [user, authLoading, router]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState('login');

  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState('');
  const [city, setCity] = useState('');

  const [adminAuthOpen, setAdminAuthOpen] = useState(false);
  const [adminAuthError, setAdminAuthError] = useState('');
  const [adminAuthLoading, setAdminAuthLoading] = useState(false);
  const [adminVerified, setAdminVerified] = useState(false);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState(false);

  const toggleMode = () => {
    if (mode === 'login') {
      setAdminVerified(false);
      setAdminAuthOpen(true);
    } else {
      setMode('login');
      setError('');
      setAdminVerified(false);
    }
  };

  const handleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
      // ⭐ FIX #2: correct route path (with (tabs) group)
      router.replace('/(tabs)/dashboard');
    } catch (err) {
      switch (err.code) {
        case 'auth/user-not-found':
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
          setError('Incorrect login details');
          break;
        case 'auth/too-many-requests':
          setError('Access temporarily blocked. Try again later.');
          break;
        default:
          setError('Access denied. Please check your credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAdminAuth = (adminEmail, adminPassword) => {
    setAdminAuthError('');
    setAdminAuthLoading(true);
    if (adminEmail === ADMIN_EMAIL && adminPassword === ADMIN_PASSWORD) {
      setAdminVerified(true);
      setAdminAuthOpen(false);
      setMode('signup');
      setError('');
    } else {
      setAdminAuthError('Invalid admin credentials. Please try again.');
    }
    setAdminAuthLoading(false);
  };

  const handleSignUp = async () => {
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    if (!role || !city) {
      setError('Please select a role and enter a city');
      return;
    }

    setLoading(true);
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;
      await setDoc(doc(db, 'Users', user.uid), {
        uid: user.uid,
        email: user.email,
        role,
        city,
        createdAt: new Date().toISOString(),
      });
      // ⭐ FIX #3: correct route path
      router.replace('/(tabs)/dashboard');
    } catch (err) {
      console.error('Sign up error:', err);
      switch (err.code) {
        case 'auth/email-already-in-use':
          setError('This email is already registered. Please sign in.');
          break;
        case 'auth/weak-password':
          setError('Password should be at least 6 characters.');
          break;
        case 'auth/invalid-email':
          setError('Invalid email address.');
          break;
        default:
          setError('Sign up failed. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (forgotEmail) => {
    setForgotError('');
    setForgotLoading(true);
    setForgotSuccess(false);
    try {
      await sendPasswordResetEmail(auth, forgotEmail);
      setForgotSuccess(true);
    } catch (err) {
      switch (err.code) {
        case 'auth/user-not-found':
          setForgotError('No account found with this email address.');
          break;
        case 'auth/invalid-email':
          setForgotError('Invalid email address.');
          break;
        default:
          setForgotError('Failed to send reset email. Please try again.');
      }
    } finally {
      setForgotLoading(false);
    }
  };

  // ⭐ FIX #4: show spinner while auth state is resolving
  // (prevents form flash for already-logged-in users)
  if (authLoading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator size="large" color="#2563eb" />
          <Text style={{ marginTop: 12, color: '#64748b' }}>Checking session…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <BrandingHero />

          <View style={styles.body}>
            {mode === 'login' ? (
              <LoginForm
                email={email}
                setEmail={setEmail}
                password={password}
                setPassword={setPassword}
                showPassword={showPassword}
                setShowPassword={setShowPassword}
                error={error}
                loading={loading}
                onSubmit={handleLogin}
                onToggleMode={toggleMode}
                onForgotPassword={() => {
                  setForgotOpen(true);
                  setForgotSuccess(false);
                  setForgotError('');
                }}
              />
            ) : (
              <SignUpForm
                email={email}
                setEmail={setEmail}
                password={password}
                setPassword={setPassword}
                confirmPassword={confirmPassword}
                setConfirmPassword={setConfirmPassword}
                role={role}
                setRole={setRole}
                city={city}
                setCity={setCity}
                showPassword={showPassword}
                setShowPassword={setShowPassword}
                error={error}
                loading={loading}
                onSubmit={handleSignUp}
                onToggleMode={() => {
                  setMode('login');
                  setError('');
                  setAdminVerified(false);
                }}
              />
            )}

            <Text style={styles.footerText}>
              © 2026 Tredy Designer Wear — Secure POS Platform
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <AdminAuthModal
        isOpen={adminAuthOpen}
        onClose={() => {
          setAdminAuthOpen(false);
          if (!adminVerified) setMode('login');
        }}
        onVerify={handleAdminAuth}
        error={adminAuthError}
        loading={adminAuthLoading}
      />

      <ForgotPasswordModal
        isOpen={forgotOpen}
        onClose={() => {
          setForgotOpen(false);
          setForgotSuccess(false);
          setForgotError('');
        }}
        onSubmit={handleForgotPassword}
        error={forgotError}
        loading={forgotLoading}
        success={forgotSuccess}
      />
    </SafeAreaView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },

  hero: { height: 240, width: '100%', position: 'relative', overflow: 'hidden' },
  heroContent: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 40,
    paddingBottom: 24,
    justifyContent: 'space-between',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center' },
  logo: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  brandName: { color: '#fff', fontSize: 18, fontWeight: '700' },
  brandSubtitle: { color: '#93c5fd', fontSize: 12, marginTop: 2 },
  heroTitle: { color: '#fff', fontSize: 26, fontWeight: '800', lineHeight: 32 },
  heroAccent: { color: '#93c5fd' },

  body: {
    flex: 1,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 32,
  },
  formContainer: {
    backgroundColor: '#fff',
    borderRadius: 24,
    padding: 24,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 6,
  },
  formHeader: { alignItems: 'center', marginBottom: 20 },
  formTitle: { fontSize: 24, fontWeight: '800', color: '#1e293b' },
  formSubtitle: { fontSize: 13, color: '#64748b', marginTop: 4 },

  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 6,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  inputIcon: { marginRight: 8 },
  input: {
    flex: 1,
    fontSize: 15,
    color: '#1e293b',
    paddingVertical: Platform.OS === 'ios' ? 12 : 8,
  },
  rightIconBtn: { padding: 4, marginLeft: 4 },

  primaryButton: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2563eb',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 4,
  },
  blueButton: {
    backgroundColor: '#2563eb',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  btnLoadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },

  linkGroup: { marginTop: 18, alignItems: 'center', gap: 10 },
  linkText: { fontSize: 13, color: '#2563eb', fontWeight: '600' },
  linkUnderline: { textDecorationLine: 'underline' },

  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { flex: 1, color: '#dc2626', fontSize: 13, fontWeight: '600' },

  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingTop: 16,
    marginTop: 20,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  securityNoteText: {
    flex: 1,
    fontSize: 11,
    color: '#94a3b8',
    lineHeight: 16,
  },

  footerText: {
    textAlign: 'center',
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 24,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    width: '100%',
    maxWidth: 420,
    padding: 22,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  modalTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#1e293b' },
  modalCloseBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  modalDescription: {
    fontSize: 13,
    color: '#64748b',
    marginBottom: 14,
    lineHeight: 18,
  },

  pickerModal: {
    backgroundColor: '#fff',
    borderRadius: 16,
    paddingVertical: 8,
    width: '100%',
    maxWidth: 380,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 8,
  },
  pickerModalTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  pickerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  pickerOptionActive: { backgroundColor: '#eef2ff' },
  pickerOptionText: { fontSize: 15, color: '#334155', fontWeight: '500' },
  pickerOptionTextActive: { color: '#4338ca', fontWeight: '700' },

  successBlock: { alignItems: 'center', paddingVertical: 16 },
  successTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#16a34a',
    marginTop: 12,
  },
  successText: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
});