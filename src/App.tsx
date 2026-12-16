import React, {
  Component,
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { z } from 'zod';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart2,
  Bell,
  Building2,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Droplets,
  FlaskConical,
  Home as HomeIcon,
  Languages,
  Leaf,
  Lightbulb,
  LogIn,
  LogOut,
  MapPin,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  ScanLine,
  ShoppingBag,
  Sparkles,
  Sprout,
  Star,
  Sun,
  Thermometer,
  Trash2,
  User as UserIcon,
  Wifi,
  WifiOff,
  Wind,
  X,
} from 'lucide-react';
import {
  addDoc,
  auth,
  collection,
  db,
  doc,
  formatFriendlyFirestoreError,
  getDoc,
  getRedirectResult,
  googleProvider,
  handleFirestoreError,
  limit,
  onAuthStateChanged,
  onSnapshot,
  OperationType,
  orderBy,
  query,
  setDoc,
  signInWithPopup,
  signInWithRedirect,
  testConnection,
  Timestamp,
  updateDoc,
  User,
  where,
} from './lib/firebase';
import {
  AlertItem,
  CropObservation,
  Farm,
  FarmPlot,
  FollowUpRecord,
  Organisation,
  SupportedLanguage,
  UserProfile,
  WeatherData,
} from './types/agritech';
import { detectIpLocation, fetchLiveWeather } from './lib/weatherService';
import { analyzeAndSaveObservation } from './lib/diagnosisEngine';
import {
  clearQueuedObservations,
  listQueuedObservations,
  removeQueuedObservation,
} from './lib/offlineQueue';
import { SUPPORTED_LANGUAGES, UGANDA_TEA_DISTRICTS } from './lib/ugandaData';
import { logAuditEvent } from './lib/auditService';
import { migrateGuestDataToFirestore } from './lib/guestMigration';
import { cn } from './lib/utils';
import {
  getAllLocalPlots,
  getLocalFarms,
  getLocalFollowUps,
  getLocalObservations,
  localFarmEventName,
} from './lib/localFarmStore';

import Button from './components/Button';
import Card from './components/Card';
import Badge from './components/Badge';
import Chip from './components/Chip';
import Loader from './components/Loader';
import Logo from './components/Logo';
import { PWAInstallButton } from './components/PWAInstallButton';
import Skeleton from './components/Skeleton';
import Onboarding from './components/Onboarding';
import Marketplace from './components/Marketplace';
import FarmerFarmsView from './components/farmer/FarmerFarmsView';
import FarmerAnalyticsView from './components/farmer/FarmerAnalyticsView';
import ScanView from './components/farmer/ScanView';
import OrganisationPortal from './components/org/OrganisationPortal';

// --- Contexts ---

interface ToastNotification {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  setProfile: React.Dispatch<React.SetStateAction<UserProfile | null>>;
  loading: boolean;
  profileLoading: boolean;
  signingIn: boolean;
  error: string | null;
  isOnline: boolean;
  isAnonymous: boolean;
  coords: { lat: number; lon: number } | null;
  weather: WeatherData | null;
  weatherLoading: boolean;
  pendingOfflineCount: number;
  syncingOffline: boolean;
  syncOfflineQueue: () => Promise<void>;
  clearOfflineQueue: () => Promise<void>;
  refreshWeather: () => Promise<WeatherData | null>;
  useGpsLocation: () => Promise<void>;
  selectDistrictLocation: (district: string, opts?: { silent?: boolean }) => Promise<void>;
  signIn: () => Promise<void>;
  signInRedirect: () => Promise<void>;
  signOut: () => Promise<void>;
  addToast: (title: string, message: string, type?: ToastNotification['type']) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

interface FarmDataContextValue {
  farms: Farm[];
  plotsByFarm: Record<string, FarmPlot[]>;
  observations: CropObservation[];
  followUps: FollowUpRecord[];
  alerts: AlertItem[];
  organisations: Organisation[];
  dataLoading: boolean;
}

const FarmDataContext = createContext<FarmDataContextValue | undefined>(undefined);

function useFarmData() {
  const ctx = useContext(FarmDataContext);
  if (!ctx) throw new Error('useFarmData must be used inside FarmDataProvider');
  return ctx;
}

// --- Theme Context ---

type ThemeMode = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setTheme: (mode: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('chaiq_theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'system';
  });

  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    theme === 'dark' || (theme === 'system' && systemDark) ? 'dark' : 'light';

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolvedTheme === 'dark' ? '#0D120F' : '#2A6F3B');
    }
    try {
      localStorage.setItem('chaiq_theme', theme);
    } catch {
      // Ignore storage write errors
    }
  }, [theme, resolvedTheme]);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const currentlyDark = prev === 'dark' || (prev === 'system' && systemDark);
      return currentlyDark ? 'light' : 'dark';
    });
  }, [systemDark]);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

function ThemeToggleButton({ className }: { className?: string }) {
  const { resolvedTheme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      title={resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}
      className={cn(
        'w-10 h-10 rounded-full bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-muted flex items-center justify-center transition-colors cursor-pointer shrink-0',
        className
      )}
    >
      {resolvedTheme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

// --- Error Boundary ---

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: null };

  static getDerivedStateFromError(err: any): ErrorBoundaryState {
    return { hasError: true, errorMessage: err?.message || 'Unexpected application error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-center font-sans">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-danger flex items-center justify-center mb-4 border border-rose-200 dark:border-rose-800/60">
            <AlertCircle size={24} />
          </div>
          <h2 className="text-xl font-bold text-text-primary mb-2">Something went wrong</h2>
          <p className="text-sm text-muted mb-6 max-w-sm">
            {this.state.errorMessage?.includes('{')
              ? 'A data synchronization error occurred. Please reload and try again.'
              : this.state.errorMessage}
          </p>
          <Button onClick={() => window.location.reload()}>Reload ChaiQ</Button>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- Providers ---

const GUEST_PROFILE_STORAGE_KEY = 'chaiq_guest_profile_v1';
const LOCATION_MODE_KEY = 'chaiq_location_mode';
const MANUAL_DISTRICT_KEY = 'chaiq_manual_district';

const loadSavedGuestData = (): Partial<UserProfile> => {
  try {
    const raw = localStorage.getItem(GUEST_PROFILE_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<UserProfile>;
  } catch {
    return {};
  }
};

const saveGuestProfileData = (updates: Partial<UserProfile>) => {
  try {
    const current = loadSavedGuestData();
    localStorage.setItem(GUEST_PROFILE_STORAGE_KEY, JSON.stringify({ ...current, ...updates }));
  } catch {
    // Ignore storage errors
  }
};

// Used only when Firebase anonymous authentication is unavailable.
// Keeps the app shell accessible and persists farmer preferences locally.
const createLocalGuestProfile = (): UserProfile => {
  const saved = loadSavedGuestData();
  const manualDistrict = (() => {
    try {
      return localStorage.getItem(MANUAL_DISTRICT_KEY) || '';
    } catch {
      return '';
    }
  })();
  const district =
    (typeof saved.district === 'string' && saved.district.trim()) ||
    manualDistrict ||
    'Kampala';
  return {
    uid: 'guest-local',
    displayName: (typeof saved.displayName === 'string' && saved.displayName.trim()) || 'Tea Farmer',
    email: '',
    phone: typeof saved.phone === 'string' ? saved.phone : '',
    role: 'farmer',
    organisationId: typeof saved.organisationId === 'string' ? saved.organisationId : '',
    organisationName: typeof saved.organisationName === 'string' ? saved.organisationName : '',
    district,
    subCounty: typeof saved.subCounty === 'string' ? saved.subCounty : '',
    location:
      (typeof saved.location === 'string' && saved.location.trim()) || `${district}, Uganda`,
    preferredLanguage:
      saved.preferredLanguage === 'Luganda' ||
      saved.preferredLanguage === 'Runyankore' ||
      saved.preferredLanguage === 'Swahili'
        ? saved.preferredLanguage
        : 'English',
    subscription: 'Free',
    farmHealth: 90,
    credits: 10,
    status: 'active',
    createdAt: Timestamp.now(),
  };
};

function stripUndefined<T extends Record<string, any>>(obj: T): T {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as T;
}

function resolveProfilePhotoUrl(
  currentUser: User | null | undefined,
  profile: Partial<UserProfile> | null | undefined
): string {
  const candidates = [
    currentUser?.photoURL,
    currentUser?.providerData?.find((provider) => provider.providerId === 'google.com')?.photoURL,
    currentUser?.providerData?.find((provider) => Boolean(provider.photoURL))?.photoURL,
    profile?.photoURL,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed && /^https?:\/\//i.test(trimmed)) {
        return trimmed.slice(0, 1000);
      }
    }
  }
  return '';
}

function formatGoogleSignInError(err: any): string | null {
  const code = err?.code || '';
  if (code === 'auth/cancelled-popup-request') {
    return null;
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in was closed before it finished. Please try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domain ${window.location.hostname} must be added under Firebase Console -> Authentication -> Settings -> Authorized domains.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In is not enabled in Firebase Authentication for this project.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while connecting to Google Sign-In. Check your internet connection and try again.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this email using a different sign-in provider.';
  }
  return err?.message || 'Unable to sign in with Google. Please try again.';
}

function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const signingInRef = useRef(false);
  const pendingWelcomeToastRef = useRef(false);

  const addToast = useCallback(
    (title: string, message: string, type: ToastNotification['type'] = 'info') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, title, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  useEffect(() => {
    testConnection();
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    getRedirectResult(auth)
      .then((cred) => {
        if (!active || !cred?.user) return;
        pendingWelcomeToastRef.current = true;
        setError(null);
      })
      .catch((redirectErr: any) => {
        if (!active) return;
        const friendly = formatGoogleSignInError(redirectErr);
        if (friendly) {
          setError(friendly);
          addToast('Google Sign-In Failed', friendly, 'error');
        }
      });
    return () => {
      active = false;
    };
  }, [addToast]);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      setUser(currentUser);

      if (!currentUser) {
        setProfile(createLocalGuestProfile());
        setProfileLoading(false);
        setError(null);
        setLoading(false);
        return;
      }

      setLoading(false);
      setProfileLoading(true);
      setError(null);
      const profileRef = doc(db, 'users', currentUser.uid);

      const normalizeUserProfile = (
        raw: Record<string, any> | undefined,
        activeUser: User
      ): UserProfile => {
        const savedGuest = loadSavedGuestData();
        const manualDistrict = (() => {
          try {
            return localStorage.getItem(MANUAL_DISTRICT_KEY) || '';
          } catch {
            return '';
          }
        })();
        const safeRole =
          raw?.role === 'farmer' ||
          raw?.role === 'field_officer' ||
          raw?.role === 'org_admin' ||
          raw?.role === 'super_admin'
            ? raw.role
            : 'farmer';
        const safeDistrict =
          (typeof raw?.district === 'string' && raw.district.trim()) ||
          (typeof savedGuest.district === 'string' && savedGuest.district.trim()) ||
          manualDistrict ||
          'Kampala';
        const googleDisplayName = (activeUser.displayName || '').trim().slice(0, 100);
        const storedDisplayName =
          typeof raw?.displayName === 'string' ? raw.displayName.trim() : '';
        const hasRealStoredName =
          Boolean(storedDisplayName) &&
          !['tea farmer', 'farmer', 'user'].includes(storedDisplayName.toLowerCase());
        const emailName = (activeUser.email || '').split('@')[0].replace(/[._-]+/g, ' ').trim();
        const safeDisplayName =
          (hasRealStoredName ? storedDisplayName : '') ||
          googleDisplayName ||
          (typeof savedGuest.displayName === 'string' && savedGuest.displayName.trim()) ||
          emailName ||
          'Tea Farmer';
        const resolvedPhoto = resolveProfilePhotoUrl(
          activeUser,
          raw as Partial<UserProfile> | undefined
        );

        return {
          // The authenticated Firebase UID is authoritative. Older guest profiles may
          // contain the placeholder `guest-local`; never let that override auth.
          uid: activeUser.uid,
          displayName: safeDisplayName.slice(0, 100),
          email:
            typeof raw?.email === 'string' && raw.email.trim()
              ? raw.email
              : activeUser.email || '',
          ...(resolvedPhoto ? { photoURL: resolvedPhoto } : {}),
          phone:
            typeof raw?.phone === 'string'
              ? raw.phone
              : typeof savedGuest.phone === 'string'
              ? savedGuest.phone
              : '',
          role: safeRole,
          organisationId: typeof raw?.organisationId === 'string' ? raw.organisationId : '',
          organisationName:
            typeof raw?.organisationName === 'string' ? raw.organisationName : '',
          district: safeDistrict,
          subCounty:
            typeof raw?.subCounty === 'string'
              ? raw.subCounty
              : typeof savedGuest.subCounty === 'string'
              ? savedGuest.subCounty
              : '',
          location:
            typeof raw?.location === 'string' && raw.location
              ? raw.location
              : `${safeDistrict}, Uganda`,
          preferredLanguage:
            raw?.preferredLanguage === 'Luganda' ||
            raw?.preferredLanguage === 'Runyankore' ||
            raw?.preferredLanguage === 'Swahili'
              ? raw.preferredLanguage
              : savedGuest.preferredLanguage === 'Luganda' ||
                savedGuest.preferredLanguage === 'Runyankore' ||
                savedGuest.preferredLanguage === 'Swahili'
              ? savedGuest.preferredLanguage
              : 'English',
          subscription: raw?.subscription === 'Premium' ? 'Premium' : 'Free',
          farmHealth: typeof raw?.farmHealth === 'number' ? raw.farmHealth : 90,
          credits: typeof raw?.credits === 'number' ? raw.credits : 10,
          status: raw?.status === 'suspended' ? 'suspended' : 'active',
          createdAt: raw?.createdAt ?? Timestamp.now(),
          updatedAt: raw?.updatedAt ?? Timestamp.now(),
        };
      };

      try {
        const snap = await getDoc(profileRef).catch((err) =>
          handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`)
        );
        let activeProfile: UserProfile;
        if (!snap.exists()) {
          const newProfile = normalizeUserProfile(undefined, currentUser);
          await setDoc(profileRef, stripUndefined(newProfile)).catch((err) =>
            handleFirestoreError(err, OperationType.CREATE, `users/${currentUser.uid}`)
          );
          const guestOrgId = loadSavedGuestData().organisationId;
          const guestOrgName = loadSavedGuestData().organisationName;
          if (guestOrgId && newProfile.role === 'farmer') {
            await updateDoc(profileRef, {
              organisationId: guestOrgId,
              organisationName: guestOrgName || '',
              updatedAt: Timestamp.now(),
            }).catch(() => {});
            newProfile.organisationId = guestOrgId;
            newProfile.organisationName = guestOrgName || '';
          }
          activeProfile = newProfile;
          setProfile(newProfile);
        } else {
          const storedProfile = snap.data();
          activeProfile = normalizeUserProfile(storedProfile, currentUser);
          setProfile(activeProfile);

          // Backfill Google identity details into older/guest-created cloud profiles.
          // Keep a real name already chosen inside ChaiQ; replace only placeholders.
          const storedName =
            typeof storedProfile.displayName === 'string' ? storedProfile.displayName.trim() : '';
          const shouldBackfillName =
            !storedName ||
            ['tea farmer', 'farmer', 'user'].includes(storedName.toLowerCase());
          const identityPatch: Record<string, unknown> = {};
          const googlePhotoURL = resolveProfilePhotoUrl(currentUser, null);
          if (googlePhotoURL && storedProfile.photoURL !== googlePhotoURL) {
            identityPatch.photoURL = googlePhotoURL;
          }
          if (shouldBackfillName && activeProfile.displayName !== storedName) {
            identityPatch.displayName = activeProfile.displayName;
          }
          if (
            (!storedProfile.email || !String(storedProfile.email).trim()) &&
            currentUser.email
          ) {
            identityPatch.email = currentUser.email;
          }
          if (Object.keys(identityPatch).length > 0) {
            identityPatch.updatedAt = Timestamp.now();
            await updateDoc(profileRef, identityPatch).catch((profileErr) => {
              console.warn('Could not backfill Google profile details:', profileErr);
            });
          }
        }

        if (pendingWelcomeToastRef.current) {
          pendingWelcomeToastRef.current = false;
          addToast(
            'Signed in with Google',
            `Welcome, ${activeProfile.displayName}!`,
            'success'
          );
        }

        migrateGuestDataToFirestore(activeProfile)
          .then((syncedCount) => {
            if (syncedCount > 0) {
              addToast(
                'Local Records Synced',
                `${syncedCount} browser farm/scan record(s) backed up to your Google Cloud account.`,
                'success'
              );
            }
          })
          .catch((syncErr) => {
            console.warn('Guest data migration warning:', syncErr);
          });

        unsubProfile = onSnapshot(
          profileRef,
          (liveSnap) => {
            if (liveSnap.exists()) {
              setProfile(normalizeUserProfile(liveSnap.data(), currentUser));
            }
          },
          (err) => {
            if (!auth.currentUser) return;
            handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`);
          }
        );
      } catch (err: any) {
        console.error('Failed to load or initialize profile:', err);
        setError(formatFriendlyFirestoreError(err, 'Unable to load your ChaiQ profile. Please check your connection.'));
      } finally {
        setProfileLoading(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, [addToast]);

  const applyResolvedLocationToProfile = useCallback(
    (data: WeatherData | null) => {
      if (!data) return;
      let mode = 'gps';
      try {
        mode = localStorage.getItem(LOCATION_MODE_KEY) || 'gps';
      } catch {
        mode = 'gps';
      }
      if (mode === 'manual') return;
      const detectedDistrict = data.resolvedDistrict;
      if (!detectedDistrict) return;
      setProfile((prev) => {
        if (!prev) return prev;
        if (prev.district === detectedDistrict && prev.location === data.location) return prev;
        const next = { ...prev, district: detectedDistrict, location: data.location };
        if (prev.uid === 'guest-local') {
          saveGuestProfileData({ district: detectedDistrict, location: data.location });
        }
        return next;
      });
    },
    []
  );

  const refreshWeather = useCallback(async (): Promise<WeatherData | null> => {
    if (!profile) return null;
    setWeatherLoading(true);
    try {
      let mode = 'gps';
      try {
        mode = localStorage.getItem(LOCATION_MODE_KEY) || 'gps';
      } catch {
        mode = 'gps';
      }
      let activeCoords = mode === 'manual' ? null : coords;
      let activeDistrict = profile.district || 'Kampala';

      if (mode !== 'manual' && !activeCoords && typeof navigator !== 'undefined' && navigator.geolocation) {
        activeCoords = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: 5000, maximumAge: 60000 }
          );
        });
        if (activeCoords) setCoords(activeCoords);
      }

      if (mode !== 'manual' && !activeCoords) {
        const ipLoc = await detectIpLocation();
        if (ipLoc) {
          activeCoords = { lat: ipLoc.lat, lon: ipLoc.lon };
          if (ipLoc.city) activeDistrict = ipLoc.city;
          setCoords(activeCoords);
        }
      }

      const data = await fetchLiveWeather(activeDistrict, activeCoords);
      if (data) {
        setWeather(data);
        applyResolvedLocationToProfile(data);
        return data;
      }
      return null;
    } finally {
      setWeatherLoading(false);
    }
  }, [profile?.district, coords, applyResolvedLocationToProfile]);

  const useGpsLocation = useCallback(async () => {
    if (!profile) return;
    try {
      localStorage.setItem(LOCATION_MODE_KEY, 'gps');
      localStorage.removeItem(MANUAL_DISTRICT_KEY);
    } catch {
      // Ignore storage errors
    }
    setWeatherLoading(true);
    try {
      let nextCoords: { lat: number; lon: number } | null = null;
      let fromIp = false;
      let fallbackCity = profile.district || 'Kampala';

      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        nextCoords = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
          );
        });
      }

      if (!nextCoords) {
        const ipLoc = await detectIpLocation();
        if (ipLoc) {
          nextCoords = { lat: ipLoc.lat, lon: ipLoc.lon };
          if (ipLoc.city) fallbackCity = ipLoc.city;
          fromIp = true;
        }
      }

      if (!nextCoords) {
        addToast(
          'Location Unavailable',
          'GPS permission is blocked. Pick your district from the list instead.',
          'warning'
        );
        return;
      }

      setCoords(nextCoords);
      const data = await fetchLiveWeather(fallbackCity, nextCoords);
      if (data) {
        setWeather(data);
        applyResolvedLocationToProfile(data);
        addToast(
          fromIp ? 'Location Detected' : 'GPS Location Updated',
          `Showing live conditions for ${data.location}.`,
          'success'
        );
      }
    } finally {
      setWeatherLoading(false);
    }
  }, [profile, addToast, applyResolvedLocationToProfile]);

  const selectDistrictLocation = useCallback(
    async (district: string, opts?: { silent?: boolean }) => {
      if (!profile) return;
      setCoords(null);
      setWeatherLoading(true);
      try {
        try {
          localStorage.setItem(LOCATION_MODE_KEY, 'manual');
          localStorage.setItem(MANUAL_DISTRICT_KEY, district);
        } catch {
          // Ignore storage errors
        }
        const nextLocation = `${district}, Uganda`;
        if (auth.currentUser && profile.uid !== 'guest-local') {
          const userDocRef = doc(db, 'users', profile.uid);
          try {
            await updateDoc(userDocRef, {
              district,
              location: nextLocation,
              updatedAt: Timestamp.now(),
            });
          } catch (writeErr: any) {
            if (writeErr?.code === 'not-found') {
              await setDoc(
                userDocRef,
                stripUndefined({
                  ...profile,
                  district,
                  location: nextLocation,
                  organisationId: '',
                  organisationName: '',
                  updatedAt: Timestamp.now(),
                })
              );
            } else {
              handleFirestoreError(writeErr, OperationType.UPDATE, `users/${profile.uid}`);
            }
          }
        } else {
          saveGuestProfileData({ district, location: nextLocation });
        }
        setProfile((prev) =>
          prev ? { ...prev, district, location: nextLocation } : prev
        );
        const data = await fetchLiveWeather(district, null);
        if (data) setWeather(data);
        if (!opts?.silent) {
          addToast('District Updated', `Showing live conditions for ${nextLocation}.`, 'success');
        }
      } catch (err: any) {
        addToast('Location Update Failed', formatFriendlyFirestoreError(err, 'Unable to switch district.'), 'error');
      } finally {
        setWeatherLoading(false);
      }
    },
    [profile, addToast]
  );

  // Automatic device GPS + IP location fallback + Weather refresh
  useEffect(() => {
    if (!profile) return;
    let active = true;

    let locationMode = 'gps';
    let savedManualDistrict = '';
    try {
      locationMode = localStorage.getItem(LOCATION_MODE_KEY) || 'gps';
      savedManualDistrict = localStorage.getItem(MANUAL_DISTRICT_KEY) || '';
    } catch {
      locationMode = 'gps';
    }

    const loadWeather = async (
      c?: { lat: number; lon: number } | null,
      fallbackDistrict?: string
    ) => {
      setWeatherLoading(true);
      try {
        const data = await fetchLiveWeather(
          fallbackDistrict || profile.district || 'Kampala',
          c
        );
        if (active && data) {
          setWeather(data);
          applyResolvedLocationToProfile(data);
        }
      } finally {
        if (active) setWeatherLoading(false);
      }
    };

    if (locationMode === 'manual') {
      loadWeather(null, savedManualDistrict || profile.district || 'Kampala');
      return () => {
        active = false;
      };
    }

    if (coords) {
      loadWeather(coords);
    }

    let resolvedFromGps = false;
    let ipStarted = false;

    const fallbackToIp = async () => {
      if (!active || resolvedFromGps || ipStarted) return;
      ipStarted = true;
      const ipLoc = await detectIpLocation();
      if (!active || resolvedFromGps) return;
      if (ipLoc) {
        const ipCoords = { lat: ipLoc.lat, lon: ipLoc.lon };
        setCoords(ipCoords);
        await loadWeather(ipCoords, ipLoc.city || profile.district || 'Kampala');
      } else {
        await loadWeather(null, profile.district || 'Kampala');
      }
    };

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      // Kick off fast IP check immediately if we don't have coords yet so UI doesn't stall
      if (!coords) {
        fallbackToIp();
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!active) return;
          resolvedFromGps = true;
          const nextCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          setCoords(nextCoords);
          loadWeather(nextCoords);
        },
        () => {
          if (!active) return;
          if (!coords) fallbackToIp();
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
      );
    } else {
      fallbackToIp();
    }

    return () => {
      active = false;
    };
  }, [profile?.uid]);

  const refreshQueueCount = useCallback(async () => {
    if (!profile?.uid) {
      setPendingOfflineCount(0);
      return;
    }
    try {
      const items = await listQueuedObservations(profile.uid);
      setPendingOfflineCount(items.length);
    } catch {
      setPendingOfflineCount(0);
    }
  }, [profile?.uid]);

  const syncOfflineQueue = useCallback(async () => {
    if (!profile || !navigator.onLine || syncingOffline) return;
    const queued = await listQueuedObservations(profile.uid).catch(() => []);
    setPendingOfflineCount(queued.length);
    if (queued.length === 0) return;

    setSyncingOffline(true);
    let syncedCount = 0;
    try {
      for (const item of queued) {
        try {
          const outcome = await analyzeAndSaveObservation(
            {
              base64: item.imageBase64,
              dataUrl: item.imageDataUrl,
              mimeType: 'image/jpeg',
            },
            {
              profile,
              farmId: item.farmId,
              farmName: item.farmName,
              plotId: item.plotId,
              plotName: item.plotName,
              notes: item.notes,
            },
            item.clientOfflineId
          );
          if (!outcome.queued) {
            await removeQueuedObservation(item.clientOfflineId);
            syncedCount += 1;
          }
        } catch (err) {
          console.warn('Failed to sync queued observation:', err);
        }
      }
      if (syncedCount > 0) {
        addToast(
          'Offline Scans Synced',
          `${syncedCount} queued observation(s) uploaded and analyzed.`,
          'success'
        );
      }
    } finally {
      await refreshQueueCount();
      setSyncingOffline(false);
    }
  }, [profile, syncingOffline, addToast, refreshQueueCount]);

  useEffect(() => {
    refreshQueueCount();
    if (isOnline && profile) {
      syncOfflineQueue();
    }
  }, [isOnline, profile?.uid]);

  const clearOfflineQueue = useCallback(async () => {
    if (!profile?.uid) return;
    await clearQueuedObservations(profile.uid);
    await refreshQueueCount();
    addToast('Offline Queue Cleared', 'Local queued field scans have been removed.', 'info');
  }, [profile?.uid, refreshQueueCount, addToast]);

  // Prefer a popup, but automatically fall back to a full-page redirect when
  // the browser blocks popups. Firebase Auth state restores the signed-in user
  // after the redirect and the existing profile listener loads their details.
  const signIn = async () => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    setSigningIn(true);
    setError(null);
    pendingWelcomeToastRef.current = true;
    try {
      await signInWithPopup(auth, googleProvider);
      // onAuthStateChanged below loads the authenticated user's cloud profile.
    } catch (err: any) {
      pendingWelcomeToastRef.current = false;
      if (err?.code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: any) {
          const redirectMsg = formatGoogleSignInError(redirectErr);
          if (redirectMsg) {
            setError(redirectMsg);
            addToast('Google Sign-In Failed', redirectMsg, 'error');
          }
          return;
        }
      }
      const msg = formatGoogleSignInError(err);
      if (msg) {
        setError(msg);
        addToast('Google Sign-In Failed', msg, 'error');
      }
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  };

  // Explicit redirect flow button for browsers that disallow popups cleanly.
  const signInRedirect = async () => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    setSigningIn(true);
    setError(null);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err: any) {
      const msg = formatGoogleSignInError(err);
      if (msg) {
        setError(msg);
        addToast('Google Sign-In Failed', msg, 'error');
      }
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  };

  const signOut = async () => {
    pendingWelcomeToastRef.current = false;
    setError(null);
    if (!auth.currentUser) {
      setProfile(createLocalGuestProfile());
      setWeather(null);
      return;
    }
    await auth.signOut();
    setProfile(null);
    setWeather(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        setProfile,
        loading,
        profileLoading,
        signingIn,
        error,
        isOnline,
        isAnonymous: Boolean(user?.isAnonymous),
        coords,
        weather,
        weatherLoading,
        pendingOfflineCount,
        syncingOffline,
        syncOfflineQueue,
        clearOfflineQueue,
        refreshWeather,
        useGpsLocation,
        selectDistrictLocation,
        signIn,
        signInRedirect,
        signOut,
        addToast,
      }}
    >
      {children}

      {/* Clean Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed top-4 right-4 z-[80] space-y-2 max-w-xs w-full pointer-events-none no-print">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cn(
                'pointer-events-auto rounded-xl border p-3.5 bg-surface shadow-md flex items-start gap-2.5 text-xs',
                t.type === 'success'
                  ? 'border-emerald-200 dark:border-emerald-800/60'
                  : t.type === 'error'
                  ? 'border-rose-200 dark:border-rose-800/60'
                  : 'border-border'
              )}
            >
              <CheckCircle2
                size={16}
                className={cn(
                  'shrink-0 mt-0.5',
                  t.type === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : t.type === 'error'
                    ? 'text-danger'
                    : 'text-primary'
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="font-bold text-text-primary">{t.title}</p>
                <p className="text-text-secondary mt-0.5">{t.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-muted hover:text-text-primary cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </AuthContext.Provider>
  );
}

function FarmDataProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const [farms, setFarms] = useState<Farm[]>([]);
  const [plotsByFarm, setPlotsByFarm] = useState<Record<string, FarmPlot[]>>({});
  const [observations, setObservations] = useState<CropObservation[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  useEffect(() => {
    if (profile?.uid === 'guest-local') {
      const refreshLocalData = () => {
        setFarms(getLocalFarms());
        setPlotsByFarm(getAllLocalPlots());
        setObservations(getLocalObservations());
        setFollowUps(getLocalFollowUps());
        setDataLoading(false);
      };
      refreshLocalData();
      window.addEventListener(localFarmEventName(), refreshLocalData);
      window.addEventListener('storage', refreshLocalData);
      setAlerts([]);
      setOrganisations([]);
      return () => {
        window.removeEventListener(localFarmEventName(), refreshLocalData);
        window.removeEventListener('storage', refreshLocalData);
      };
    }
    if (!profile?.uid) {
      setFarms([]);
      setPlotsByFarm({});
      setObservations([]);
      setFollowUps([]);
      setAlerts([]);
      setOrganisations([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    const sortByCreatedDesc = <T extends { createdAt?: any }>(items: T[]) =>
      items.sort((a, b) => {
        const aMs = typeof a.createdAt?.toMillis === 'function' ? a.createdAt.toMillis() : 0;
        const bMs = typeof b.createdAt?.toMillis === 'function' ? b.createdAt.toMillis() : 0;
        return bMs - aMs;
      });

    const unsubFarms = onSnapshot(
      query(collection(db, 'farms'), where('farmerId', '==', profile.uid)),
      (snap) => {
        setFarms(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Farm)));
        setDataLoading(false);
      },
      (err) => {
        setDataLoading(false);
        if (!auth.currentUser) return;
        handleFirestoreError(err, OperationType.LIST, 'farms');
      }
    );

    const unsubObs = onSnapshot(
      query(collection(db, 'observations'), where('farmerId', '==', profile.uid), limit(50)),
      (snap) => {
        setObservations(
          sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CropObservation)))
        );
      },
      (err) => {
        if (!auth.currentUser) return;
        handleFirestoreError(err, OperationType.LIST, 'observations');
      }
    );

    const unsubFollowUps = onSnapshot(
      query(collection(db, 'followUps'), where('farmerId', '==', profile.uid), limit(50)),
      (snap) => {
        setFollowUps(
          sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FollowUpRecord)))
        );
      },
      (err) => {
        if (!auth.currentUser) return;
        handleFirestoreError(err, OperationType.LIST, 'followUps');
      }
    );

    const unsubAlerts = onSnapshot(
      query(collection(db, 'alerts'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => setAlerts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AlertItem))),
      (err) => {
        if (!auth.currentUser) return;
        handleFirestoreError(err, OperationType.LIST, 'alerts');
      }
    );

    const unsubOrgs = onSnapshot(
      query(collection(db, 'organisations'), orderBy('name', 'asc')),
      (snap) => setOrganisations(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Organisation))),
      (err) => {
        if (!auth.currentUser) return;
        handleFirestoreError(err, OperationType.LIST, 'organisations');
      }
    );

    return () => {
      unsubFarms();
      unsubObs();
      unsubFollowUps();
      unsubAlerts();
      unsubOrgs();
    };
  }, [profile?.uid]);

  // Subscribe to plots subcollection for each registered farm
  useEffect(() => {
    if (profile?.uid === 'guest-local') return;
    if (farms.length === 0) {
      setPlotsByFarm({});
      return;
    }

    const unsubs = farms.map((farm) =>
      onSnapshot(
        collection(db, `farms/${farm.id}/plots`),
        (snap) => {
          const plots = snap.docs.map((d) => ({ id: d.id, ...d.data() } as FarmPlot));
          setPlotsByFarm((prev) => ({ ...prev, [farm.id]: plots }));
        },
        (err) => {
          if (!auth.currentUser) return;
          handleFirestoreError(err, OperationType.LIST, `farms/${farm.id}/plots`);
        }
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [farms, profile?.uid]);

  return (
    <FarmDataContext.Provider
      value={{
        farms,
        plotsByFarm,
        observations,
        followUps,
        alerts,
        organisations,
        dataLoading,
      }}
    >
      {children}
    </FarmDataContext.Provider>
  );
}

// --- Circular Health Ring (Screen 1 Crop Health Cards) ---

function HealthRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const strokeClass =
    clamped >= 75 ? 'stroke-secondary' : clamped >= 50 ? 'stroke-warning' : 'stroke-danger';

  return (
    <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
      <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r={radius} fill="none" className="stroke-border" strokeWidth="3.5" />
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          className={strokeClass}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute text-[11px] font-bold text-text-primary tabular-nums">
        {clamped}%
      </span>
    </div>
  );
}

// --- Pages ---

function LoginPage() {
  const { signIn, signInRedirect, loading, signingIn, error } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader variant="app" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-5 py-10 font-sans">
      <div className="w-full max-w-md bg-surface border border-border rounded-2xl p-7 sm:p-9 space-y-7">
        <div className="space-y-4">
          <Logo size="lg" showText />
          <div className="space-y-1.5 pt-2">
            <h1 className="text-2xl font-bold text-text-primary tracking-tight">
              Uganda Tea Agricultural Intelligence
            </h1>
            <p className="text-sm text-text-secondary leading-relaxed">
              Monitor crop health, capture offline field scans, coordinate extension visits, and trade in the Uganda Tea Marketplace.
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-start gap-2.5">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-3">
          <Button size="lg" fullWidth onClick={signIn} disabled={signingIn}>
            <LogIn size={18} />
            <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
          </Button>
          <Button size="md" variant="outline" fullWidth onClick={signInRedirect} disabled={signingIn}>
            Use Redirect Sign-In
          </Button>
        </div>

        <div className="pt-4 border-t border-border grid grid-cols-3 gap-2 text-center text-[11px] text-muted">
          <div className="p-2 rounded-lg bg-background">
            <p className="font-bold text-text-primary">Farmer</p>
            <p>Offline Scan</p>
          </div>
          <div className="p-2 rounded-lg bg-background">
            <p className="font-bold text-text-primary">Organisation</p>
            <p>Case & Visits</p>
          </div>
          <div className="p-2 rounded-lg bg-background">
            <p className="font-bold text-text-primary">Market</p>
            <p>UGX Trade</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function HomePage({
  onOpenScan,
  onOpenSoilReadings,
}: {
  onOpenScan: () => void;
  onOpenSoilReadings: () => void;
}) {
  const navigate = useNavigate();
  const {
    user,
    profile,
    weather,
    weatherLoading,
    isOnline,
    pendingOfflineCount,
    syncingOffline,
    syncOfflineQueue,
    refreshWeather,
    useGpsLocation,
    selectDistrictLocation,
    addToast,
  } = useAuth();
  const { farms, plotsByFarm, observations, followUps, alerts, dataLoading } = useFarmData();
  const [refreshingWeather, setRefreshingWeather] = useState(false);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [profileImageFailed, setProfileImageFailed] = useState(false);

  // Prefer the live Firebase Auth photo over a potentially stale Firestore
  // copy. Older profiles may contain an expired/broken URL from a previous login.
  const profilePhotoUrl = resolveProfilePhotoUrl(user, profile);

  // If the signed-in account supplies a new photo URL or connectivity recovers,
  // retry the profile image instead of keeping the initials fallback.
  useEffect(() => {
    setProfileImageFailed(false);
  }, [profilePhotoUrl, isOnline]);

  const cropHealthRows = useMemo(() => {
    const scoreFromObs = (list: CropObservation[]): number | null => {
      if (list.length === 0) return null;
      const total = list.reduce(
        (sum, o) => sum + (o.severity === 'Low' ? 92 : o.severity === 'Medium' ? 65 : 38),
        0
      );
      return Math.round(total / list.length);
    };

    const rows: { id: string; title: string; subtitle: string; health: number | null }[] = [];
    farms.forEach((farm) => {
      const plots = plotsByFarm[farm.id] || [];
      if (plots.length > 0) {
        plots.forEach((plot) => {
          const plotObs = observations.filter((o) => o.plotId === plot.id);
          const farmObs = observations.filter((o) => o.farmId === farm.id);
          const derived = plot.healthScore ?? scoreFromObs(plotObs) ?? farm.healthScore ?? scoreFromObs(farmObs);
          rows.push({
            id: plot.id,
            title: plot.teaVariety,
            subtitle: `${plot.growthStage || 'Active Block'} · ${farm.name}`,
            health: derived ?? null,
          });
        });
      } else {
        const farmObs = observations.filter((o) => o.farmId === farm.id);
        const derived = farm.healthScore ?? scoreFromObs(farmObs);
        rows.push({
          id: farm.id,
          title: farm.name,
          subtitle: `${farm.district} · ${farm.acreage} acres`,
          health: derived ?? null,
        });
      }
    });
    return rows;
  }, [farms, plotsByFarm, observations]);

  if (!profile) return null;

  const safeDisplayName = (profile.displayName || 'Tea Farmer').trim() || 'Tea Farmer';
  const firstName = safeDisplayName.split(/\s+/)[0] || 'Farmer';
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  const primaryFarm = farms[0];
  const hasFarmMoisture = primaryFarm?.soilMoisture !== undefined;
  const hasFarmPh = primaryFarm?.soilPh !== undefined;
  const hasFarmNitrogen = Boolean(primaryFarm?.nitrogenLevel);

  const soilMoisture = primaryFarm?.soilMoisture ?? weather?.soilMoisturePct;
  const soilPh = primaryFarm?.soilPh ?? weather?.soilPh;
  const nitrogenLevel = primaryFarm?.nitrogenLevel ?? weather?.nitrogenLevel;

  const pendingFollowUps = followUps.filter((f) => f.outcome === 'Pending').length;
  const latestHighRisk = observations.find((o) => o.severity === 'High');
  const topAlert = alerts[0];

  const insightText = latestHighRisk
    ? `${latestHighRisk.diseaseName || 'Crop issue'} reported recently. Inspect adjacent bushes and complete follow-up due ${latestHighRisk.followUpDate || 'soon'}.`
    : pendingFollowUps > 0
    ? `You have ${pendingFollowUps} pending post-treatment follow-up check(s). Log recovery updates to keep plot health accurate.`
    : soilMoisture !== undefined && soilMoisture < 35
    ? `Topsoil moisture (${soilMoisture}%) is low around ${hasFarmMoisture ? primaryFarm?.name || 'your farm' : weather?.location || profile.district || 'your area'}. Apply mulch along feeder rows to conserve water.`
    : soilPh !== undefined && (soilPh < 4.5 || soilPh > 5.8)
    ? `Soil pH (${soilPh}) is outside the optimal 4.5–5.8 tea range. Review soil amendment with your extension officer.`
    : topAlert
    ? `${topAlert.title || 'Advisory'}: ${topAlert.message || ''}`
    : weather?.advice ||
      (farms.length === 0
        ? 'Register your first tea farm and capture a leaf scan to start live field health tracking.'
        : 'Log soil readings or capture a leaf scan to generate live agronomic insights for your plots.');

  const initials = safeDisplayName
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleRefreshTemp = async () => {
    setRefreshingWeather(true);
    try {
      const updated = await refreshWeather();
      addToast(
        'Surroundings Updated',
        `Synced live weather & soil telemetry for ${updated?.location || weather?.location || profile.district || 'your area'}.`,
        'info'
      );
    } finally {
      setRefreshingWeather(false);
    }
  };

  const greetingLower =
    hour < 12 ? 'morning,' : hour < 17 ? 'afternoon,' : 'evening,';
  const greetingName =
    firstName.toLowerCase() === 'tea' && safeDisplayName.toLowerCase().startsWith('tea farmer')
      ? 'Farmer'
      : firstName;

  const avgHealth = useMemo(() => {
    const valid = cropHealthRows.map((r) => r.health).filter((v): v is number => v !== null);
    if (valid.length === 0) return observations.length > 0 ? 84 : 92;
    return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
  }, [cropHealthRows, observations.length]);

  const displayDistrict =
    weather?.resolvedDistrict ||
    (weather?.location ? weather.location.split(',')[0].trim() : '') ||
    profile.district ||
    'Kampala';

  return (
    <div className="space-y-4 pb-28 md:pb-12 font-sans">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 items-start">
        {/* Left Primary Column: Stacked Display Greeting + Dark Field Map Card + Electric Lime CTA */}
        <div className="lg:col-span-7 space-y-4">
          {/* Oversize Stacked Greeting + Lime-Ringed Avatar */}
          <div className="pt-1 flex items-start justify-between gap-4">
            <h1 className="text-[36px] sm:text-[44px] font-semibold text-text-primary display-hero">
              Good
              <br />
              {greetingLower}
              <br />
              {greetingName}
            </h1>
            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label="Profile and settings"
              className="w-14 h-14 rounded-full bg-lime p-[3px] flex items-center justify-center shrink-0 overflow-hidden hover:scale-105 active:scale-95 transition-transform cursor-pointer mt-1"
            >
              <span className="w-full h-full rounded-full bg-[#111312] text-white font-bold text-sm flex items-center justify-center overflow-hidden">
                {profilePhotoUrl && !profileImageFailed ? (
                  <img
                    src={profilePhotoUrl}
                    alt={safeDisplayName}
                    referrerPolicy="no-referrer"
                    onError={() => setProfileImageFailed(true)}
                    className="block w-full h-full rounded-full object-cover"
                  />
                ) : (
                  initials || <UserIcon size={18} />
                )}
              </span>
            </button>
          </div>

          {/* Offline / Pending Sync Notice */}
          {(!isOnline || pendingOfflineCount > 0) && (
            <div className="rounded-[24px] bg-amber-500/12 dark:bg-amber-950/40 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-100 font-medium">
                <WifiOff size={15} className="shrink-0 text-amber-700 dark:text-amber-300" />
                <span>
                  {!isOnline
                    ? `Offline mode · ${pendingOfflineCount} scan(s) queued`
                    : `${pendingOfflineCount} offline scan(s) ready to sync`}
                </span>
              </div>
              {isOnline && pendingOfflineCount > 0 && (
                <Button size="sm" variant="lime" onClick={syncOfflineQueue} disabled={syncingOffline}>
                  <RefreshCw size={13} className={syncingOffline ? 'animate-spin' : ''} />
                  <span>{syncingOffline ? 'Syncing...' : 'Sync Now'}</span>
                </Button>
              )}
            </div>
          )}

          {/* Subtle Section Kicker */}
          <p className="text-sm font-medium text-text-secondary pt-0.5">
            Today&apos;s field suggestion
          </p>

          {/* Dark Obsidian ChaiQ Plantation Contour & Parcel Hero Card */}
          <div className="relative rounded-[30px] bg-[#111312] text-white p-5 sm:p-6 overflow-hidden min-h-[228px] flex flex-col justify-between gap-4">
            {/* Authentic ChaiQ Tea Plantation Terraced Contours & Parcel Graphic */}
            <svg
              aria-hidden="true"
              viewBox="0 0 400 220"
              className="absolute inset-0 w-full h-full pointer-events-none"
              preserveAspectRatio="none"
            >
              {/* Highland elevation contour bands */}
              <g stroke="rgba(255,255,255,0.06)" strokeWidth="1" fill="none">
                <path d="M -20 42 C 90 18, 195 66, 305 34 S 410 52, 430 40" />
                <path d="M -20 76 C 85 52, 200 98, 310 66 S 410 86, 430 74" />
                <path d="M -20 112 C 95 88, 210 132, 318 100 S 410 118, 430 108" />
                <path d="M -20 148 C 100 124, 215 166, 326 136 S 410 152, 430 144" />
                <path d="M -20 184 C 110 162, 225 198, 336 172 S 410 186, 430 178" />
              </g>
              {/* Terraced tea hedge rows inside estate parcel */}
              <g stroke="rgba(186,236,52,0.16)" strokeWidth="1.2" fill="none">
                <path d="M 190 104 Q 252 88 318 96" />
                <path d="M 185 117 Q 252 101 324 109" />
                <path d="M 182 130 Q 252 114 329 122" />
                <path d="M 184 143 Q 254 127 332 135" />
              </g>
              {/* Highlighted ChaiQ Tea Block Parcel Boundary */}
              <polygon
                points="178,96 322,82 342,146 196,158"
                fill="rgba(186,236,52,0.07)"
                stroke="#BAEC34"
                strokeWidth="1.5"
                strokeDasharray="5 4"
                strokeOpacity="0.65"
              />
              {/* Estate parcel corner markers */}
              <circle cx="178" cy="96" r="2.5" fill="#BAEC34" opacity="0.7" />
              <circle cx="322" cy="82" r="2.5" fill="#BAEC34" opacity="0.7" />
              <circle cx="342" cy="146" r="2.5" fill="#BAEC34" opacity="0.7" />
              {/* Primary Active Tea Plot Beacon */}
              <circle cx="262" cy="118" r="18" fill="rgba(186,236,52,0.16)" />
              <circle cx="262" cy="118" r="9" fill="rgba(186,236,52,0.3)" />
              <circle cx="262" cy="118" r="4.5" fill="#BAEC34" />
            </svg>

            {/* Top Weather & Location Row */}
            <div className="relative z-10 flex items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setShowLocationPicker((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-white/85 hover:text-lime transition-colors cursor-pointer max-w-full"
                >
                  <MapPin size={13} className="text-lime shrink-0" />
                  <span className="truncate">
                    {weather?.location ||
                      (weatherLoading
                        ? 'Detecting location...'
                        : profile.location || `${profile.district || 'Kampala'}, Uganda`)}
                  </span>
                </button>
                <div className="flex items-baseline gap-2.5">
                  <p className="text-4xl font-bold tracking-tight tabular-nums text-white leading-none">
                    {weather ? `${weather.tempC}°C` : '--°C'}
                  </p>
                  <span className="text-xs font-medium text-white/75">
                    {weather
                      ? weather.condition
                      : weatherLoading
                      ? 'Syncing...'
                      : 'Offline'}
                  </span>
                </div>
              </div>

              <div className="text-right shrink-0 space-y-1">
                <span className="inline-block text-[11px] font-semibold text-lime">
                  {primaryFarm ? primaryFarm.name : `${displayDistrict} Belt`}
                </span>
                <p className="text-xs font-medium text-white/80 tabular-nums">
                  {weather ? `${weather.humidity}% RH` : '--%'} · {weather ? `${weather.windKph} km/h` : '--'}
                </p>
                {weather?.elevationM !== undefined && (
                  <p className="text-[11px] text-white/60 tabular-nums">
                    Elev {weather.elevationM}m
                  </p>
                )}
              </div>
            </div>

            {/* Expandable District / GPS Picker */}
            {showLocationPicker && (
              <div className="relative z-10 flex flex-wrap items-center gap-2 bg-white/10 backdrop-blur-sm rounded-2xl p-2.5">
                <button
                  type="button"
                  onClick={async () => {
                    await useGpsLocation();
                    setShowLocationPicker(false);
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-lime text-[#111312] text-xs font-bold cursor-pointer hover:bg-lime-hover"
                >
                  Use Live GPS
                </button>
                <select
                  aria-label="Select Uganda tea district"
                  value={profile.district || 'Kampala'}
                  onChange={async (e) => {
                    await selectDistrictLocation(e.target.value);
                    setShowLocationPicker(false);
                  }}
                  className="px-3 py-1.5 rounded-full bg-[#1E211F] text-white text-xs font-semibold cursor-pointer focus:outline-none"
                >
                  {UGANDA_TEA_DISTRICTS.map((d) => (
                    <option key={d} value={d} className="text-text-primary bg-surface">
                      {d}, Uganda
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Bottom Tea Microclimate & Plucking Status Strip + Location Pill CTA */}
            <div className="relative z-10 flex items-end justify-between gap-3 pt-2">
              <div className="space-y-1 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-lime/90">
                  <span className="w-1.5 h-1.5 rounded-full bg-lime" />
                  <span>
                    {weather && weather.humidity >= 85
                      ? 'Blister Blight Watch · High Canopy RH'
                      : 'Plucking & Spray Window'}
                  </span>
                </span>
                <p className="text-[11px] font-medium text-white/75 tabular-nums truncate">
                  {weather
                    ? [
                        weather.soilTempC !== undefined ? `Soil ${weather.soilTempC}°C` : null,
                        weather.precipitationMm !== undefined ? `Rain ${weather.precipitationMm} mm` : null,
                        weather.locationSource === 'gps' ? 'Live GPS' : 'District station',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'Tap Location to set GPS or tea district'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLocationPicker((v) => !v)}
                className="px-5 py-2.5 rounded-full bg-white text-[#111312] text-xs font-bold hover:bg-white/90 active:scale-95 transition-all shrink-0 cursor-pointer shadow-sm"
              >
                {showLocationPicker ? 'Confirm' : 'Location'}
              </button>
            </div>
          </div>

          {/* Signature Full-Width Electric Lime Action Strip */}
          <button
            type="button"
            onClick={onOpenScan}
            className="w-full rounded-[28px] bg-lime hover:bg-lime-hover text-[#111312] px-5 py-4 flex items-center justify-between gap-4 text-left transition-all active:scale-[0.99] cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-lg font-bold tracking-tight text-[#111312]">
                Scan tea leaf
              </p>
              <p className="text-xs font-medium text-[#111312]/75 truncate">
                AI health diagnosis &amp; treatment steps · {displayDistrict}
              </p>
            </div>
            <span className="w-11 h-11 rounded-full bg-[#111312] text-white flex items-center justify-center shrink-0">
              <ArrowRight size={19} />
            </span>
          </button>
        </div>

        {/* Right Secondary Column: High-Contrast Light & Obsidian Bento Grid + Crop Health */}
        <div className="lg:col-span-5 space-y-4">
          {/* Row 1: Light Bento Card + Obsidian Lime Star Card */}
          <div className="grid grid-cols-2 gap-3">
            <Card onClick={onOpenSoilReadings} className="p-5 space-y-2 rounded-[28px]">
              <p className="text-[11px] font-semibold text-muted uppercase tracking-wide">
                Moisture
              </p>
              <p className="text-3xl font-bold tracking-tight text-text-primary tabular-nums">
                {soilMoisture !== undefined ? `${soilMoisture}%` : '--'}
              </p>
              <p className="text-xs font-medium text-text-secondary">
                {soilMoisture === undefined
                  ? weatherLoading
                    ? 'Syncing'
                    : 'Not logged'
                  : `${soilMoisture < 35 ? 'Low level' : 'Optimal'}${!hasFarmMoisture ? ' · Area' : ''}`}
              </p>
            </Card>

            <button
              type="button"
              onClick={onOpenSoilReadings}
              className="rounded-[28px] bg-[#111312] text-white p-5 space-y-2 text-left hover:bg-[#1B1E1C] active:scale-[0.99] transition-all cursor-pointer"
            >
              <div className="flex items-center gap-1.5">
                <Star size={14} className="text-lime fill-lime shrink-0" />
                <span className="text-[11px] font-semibold text-white/70 uppercase tracking-wide">
                  Soil pH &amp; N
                </span>
              </div>
              <p className="text-2xl font-bold tracking-tight text-lime tabular-nums">
                {soilPh !== undefined ? `pH ${soilPh}` : '--'}
              </p>
              <p className="text-xs font-medium text-white/75 truncate tabular-nums">
                {nitrogenLevel
                  ? `${nitrogenLevel} N${!hasFarmNitrogen && weather?.soilNitrogenGkg !== undefined ? ` · ${weather.soilNitrogenGkg} g/kg` : ''}`
                  : weatherLoading
                  ? 'Syncing...'
                  : 'Tap to log soil'}
              </p>
            </button>
          </div>

          {/* Row 2: Obsidian Advisory Progress Card + Light Temp Card */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => navigate('/analytics')}
              className="rounded-[28px] bg-[#111312] text-white p-5 space-y-2.5 text-left hover:bg-[#1B1E1C] active:scale-[0.99] transition-all cursor-pointer flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="text-[11px] font-semibold text-white/65">Canopy Score</span>
                <span className="text-[11px] font-semibold text-lime">
                  {pendingFollowUps > 0 ? `${pendingFollowUps} due` : 'Active'}
                </span>
              </div>
              <p className="text-2xl font-bold tracking-tight text-white tabular-nums">
                {avgHealth}%
              </p>
              <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-lime transition-all"
                  style={{ width: `${Math.max(12, Math.min(100, avgHealth))}%` }}
                />
              </div>
              <p className="text-[11px] text-white/70 line-clamp-1">
                {farms.length} farm{farms.length === 1 ? '' : 's'} · {observations.length} scan{observations.length === 1 ? '' : 's'}
              </p>
            </button>

            <Card onClick={handleRefreshTemp} className="p-5 space-y-2 rounded-[28px] flex flex-col justify-between">
              <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted uppercase tracking-wide">
                <span>Temp</span>
                <RefreshCw
                  size={12}
                  className={refreshingWeather || weatherLoading ? 'animate-spin text-text-primary' : 'text-muted'}
                />
              </div>
              <p className="text-3xl font-bold tracking-tight text-text-primary tabular-nums">
                {weather ? `${weather.tempC}°C` : '--°C'}
              </p>
              <p className="text-xs font-medium text-text-secondary truncate">
                {weather ? weather.condition : weatherLoading ? 'Syncing' : 'Offline'}
              </p>
            </Card>
          </div>

          {/* Field Advisory Strip */}
          <div className="rounded-[26px] bg-surface px-4 py-3.5 flex items-start gap-3">
            <div className="w-9 h-9 rounded-full bg-[#111312] text-lime flex items-center justify-center shrink-0 mt-0.5">
              <Lightbulb size={16} strokeWidth={2.2} />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-text-primary">Field insight</span>
                <button
                  type="button"
                  onClick={() => navigate('/analytics')}
                  className="text-[11px] font-semibold text-text-secondary hover:text-text-primary cursor-pointer"
                >
                  Details →
                </button>
              </div>
              <p className="text-xs text-text-secondary leading-relaxed line-clamp-2">{insightText}</p>
            </div>
          </div>

          {/* Crop Health & Farms Clean List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-bold text-text-primary">Crop Health</h2>
              <button
                type="button"
                onClick={() => navigate('/farms')}
                className="text-xs font-semibold text-text-secondary hover:text-text-primary cursor-pointer"
              >
                View all →
              </button>
            </div>

            {dataLoading ? (
              <Skeleton className="h-32 rounded-[28px]" />
            ) : cropHealthRows.length === 0 ? (
              <Card className="p-4 flex items-center justify-between gap-3 rounded-[28px]">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[#111312] text-lime flex items-center justify-center shrink-0">
                    <Leaf size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-text-primary truncate">Add your tea farm</p>
                    <p className="text-xs text-muted truncate">Track plots &amp; tea clones</p>
                  </div>
                </div>
                <Button size="sm" variant="lime" onClick={() => navigate('/farms')}>
                  <Plus size={14} />
                  <span>Add</span>
                </Button>
              </Card>
            ) : (
              <Card className="p-0 overflow-hidden divide-y divide-border rounded-[28px]">
                {cropHealthRows.slice(0, 4).map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => navigate('/farms')}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-surface-muted/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-[#111312] text-lime flex items-center justify-center shrink-0">
                        <Sprout size={17} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-text-primary truncate">{row.title}</p>
                        <p className="text-xs text-muted truncate">{row.subtitle}</p>
                      </div>
                    </div>
                    {row.health !== null ? (
                      <HealthRing percent={row.health} />
                    ) : (
                      <span className="text-xs font-semibold text-muted shrink-0">Unassessed</span>
                    )}
                  </button>
                ))}
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const alertSchema = z.object({
  title: z.string().min(3, 'Title is required').max(140),
  message: z.string().min(10, 'Message must be at least 10 characters').max(1000),
  type: z.enum(['warning', 'info', 'danger']),
  category: z.enum(['Pest', 'Disease', 'Weather', 'Advisory']),
  region: z.string().min(2).max(100),
});

function AlertsPage() {
  const { profile, addToast } = useAuth();
  const { alerts } = useFarmData();
  const [categoryFilter, setCategoryFilter] = useState<'All' | 'Pest' | 'Disease' | 'Weather' | 'Advisory'>('All');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: '',
    message: '',
    type: 'warning' as 'warning' | 'info' | 'danger',
    category: 'Disease' as 'Pest' | 'Disease' | 'Weather' | 'Advisory',
    region: profile?.district || 'Kampala',
  });

  const canPostAlert = profile?.role === 'org_admin' || profile?.role === 'super_admin';

  const filteredAlerts = alerts.filter(
    (a) => categoryFilter === 'All' || (a.category || 'Advisory') === categoryFilter
  );

  const handlePublishAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const parsed = alertSchema.parse(form);
      const payload: Record<string, any> = {
        ...parsed,
        createdAt: Timestamp.now(),
      };
      if (profile.organisationId) {
        payload.organisationId = profile.organisationId;
      }
      const docRef = await addDoc(collection(db, 'alerts'), payload).catch((err) =>
        handleFirestoreError(err, OperationType.CREATE, 'alerts')
      );
      await logAuditEvent({
        action: 'PUBLISH_ALERT',
        entityType: 'alert',
        entityId: docRef.id,
        organisationId: profile.organisationId || undefined,
        actorRole: profile.role,
        details: `Published ${parsed.category} alert for ${parsed.region}`,
      });
      setShowCreateModal(false);
      setForm({
        title: '',
        message: '',
        type: 'warning',
        category: 'Disease',
        region: profile.district || 'Kampala',
      });
      addToast('Alert Published', 'Farmers in the selected district can now view this advisory.', 'success');
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFormError(err.issues[0].message);
      } else {
        setFormError(formatFriendlyFirestoreError(err, 'Unable to publish alert.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 pb-24 md:pb-10 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted">District & Agronomy Bulletins</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">Alerts & Advisories</h1>
        </div>
        {canPostAlert && (
          <Button
            size="sm"
            onClick={() => {
              setForm((prev) => ({ ...prev, region: profile?.district || 'Kampala' }));
              setFormError(null);
              setShowCreateModal(true);
            }}
          >
            <Plus size={16} />
            <span>Post Advisory</span>
          </Button>
        )}
      </div>

      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {(['All', 'Pest', 'Disease', 'Weather', 'Advisory'] as const).map((cat) => (
          <Chip key={cat} active={categoryFilter === cat} onClick={() => setCategoryFilter(cat)}>
            {cat}
          </Chip>
        ))}
      </div>

      {filteredAlerts.length === 0 ? (
        <Card className="p-8 text-center space-y-2">
          <Bell size={26} className="text-muted mx-auto" />
          <p className="text-sm font-bold text-text-primary">No active alerts in this category</p>
          <p className="text-xs text-muted">
            Regional disease, pest, and weather advisories from extension teams appear here.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredAlerts.map((alert) => {
            const dt =
              alert.createdAt && typeof alert.createdAt.toDate === 'function'
                ? alert.createdAt.toDate().toLocaleDateString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                  })
                : 'Recent';
            return (
              <Card key={alert.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle
                      size={17}
                      className={
                        alert.type === 'danger'
                          ? 'text-danger'
                          : alert.type === 'warning'
                          ? 'text-warning'
                          : 'text-primary'
                      }
                    />
                    <h3 className="text-sm font-bold text-text-primary">{alert.title}</h3>
                  </div>
                  <Badge
                    variant={
                      alert.type === 'danger'
                        ? 'danger'
                        : alert.type === 'warning'
                        ? 'warning'
                        : 'info'
                    }
                  >
                    {alert.category || alert.type}
                  </Badge>
                </div>
                <p className="text-xs text-text-secondary leading-relaxed">{alert.message}</p>
                <div className="flex items-center justify-between text-[11px] text-muted pt-1">
                  <span>{alert.region || 'Uganda'}</span>
                  <span className="tabular-nums">{dt}</span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">Publish Regional Advisory</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handlePublishAlert} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Title</label>
                <input
                  required
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. Blister Blight Watch — Kabarole Highlands"
                  className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-text-secondary">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as any })}
                    className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-2.5 text-xs font-semibold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="Disease">Disease</option>
                    <option value="Pest">Pest</option>
                    <option value="Weather">Weather</option>
                    <option value="Advisory">Advisory</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-text-secondary">Severity</label>
                  <select
                    value={form.type}
                    onChange={(e) => setForm({ ...form, type: e.target.value as any })}
                    className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-2.5 text-xs font-semibold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="info">Info</option>
                    <option value="warning">Warning</option>
                    <option value="danger">Urgent</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-text-secondary">District</label>
                  <select
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                    className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-2.5 text-xs font-semibold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {UGANDA_TEA_DISTRICTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Advisory Message</label>
                <textarea
                  required
                  rows={3}
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                  placeholder="Provide practical guidance for farmers..."
                  className="w-full bg-surface border border-border rounded-xl p-3 text-sm text-text-primary placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              {formError && <p className="text-xs font-semibold text-danger">{formError}</p>}
              <Button type="submit" fullWidth disabled={submitting}>
                {submitting ? 'Publishing...' : 'Publish Alert'}
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const settingsProfileSchema = z.object({
  displayName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  phone: z.string().trim().max(30).optional(),
  district: z.string().min(2, 'Select a district').max(80),
  subCounty: z.string().trim().max(80).optional(),
  organisationId: z.string().max(128).optional(),
});

function SettingsPage({ onRestartOnboarding }: { onRestartOnboarding: () => void }) {
  const navigate = useNavigate();
  const {
    user,
    profile,
    setProfile,
    isOnline,
    weather,
    error: authError,
    pendingOfflineCount,
    syncingOffline,
    syncOfflineQueue,
    clearOfflineQueue,
    selectDistrictLocation,
    signingIn,
    signIn,
    signOut,
    addToast,
  } = useAuth();
  const { farms, observations, followUps, alerts, organisations } = useFarmData();
  const [settingsPhotoFailed, setSettingsPhotoFailed] = useState(false);
  const settingsPhotoUrl = resolveProfilePhotoUrl(user, profile);
  useEffect(() => {
    setSettingsPhotoFailed(false);
  }, [settingsPhotoUrl, isOnline]);
  // Treat a linked Google identity or a non-anonymous Firebase account as signed in.
  // This also handles Firebase sessions whose isAnonymous flag is stale after provider linking.
  const hasCloudAccount = Boolean(
    user &&
      (!user.isAnonymous ||
        Boolean(user.email) ||
        user.providerData.some((provider) => provider.providerId === 'google.com'))
  );
  const { theme, setTheme } = useTheme();
  const [savingLang, setSavingLang] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null);
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);

  const [profileForm, setProfileForm] = useState({
    displayName: profile?.displayName || '',
    phone: profile?.phone || '',
    district: profile?.district || 'Kampala',
    subCounty: profile?.subCounty || '',
    organisationId: profile?.organisationId || '',
  });

  useEffect(() => {
    if (!profile) return;
    setProfileForm({
      displayName: profile.displayName || '',
      phone: profile.phone || '',
      district: profile.district || 'Kampala',
      subCounty: profile.subCounty || '',
      organisationId: profile.organisationId || '',
    });
  }, [
    profile?.uid,
    profile?.displayName,
    profile?.phone,
    profile?.district,
    profile?.subCounty,
    profile?.organisationId,
  ]);

  if (!profile) return null;

  const canAccessOrg =
    profile.role === 'field_officer' ||
    profile.role === 'org_admin' ||
    profile.role === 'super_admin';
  const canEditOrgLink = (profile.role || 'farmer') === 'farmer';
  const pendingFollowUpsCount = followUps.filter((f) => f.outcome === 'Pending').length;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileError(null);
    setProfileSavedMsg(null);
    try {
      const parsed = settingsProfileSchema.parse(profileForm);
      const selectedOrg = organisations.find((o) => o.id === parsed.organisationId);
      const nextOrgId = canEditOrgLink
        ? parsed.organisationId || ''
        : profile.organisationId || '';
      const nextOrgName = canEditOrgLink
        ? selectedOrg?.name || ''
        : profile.organisationName || '';

      const updates: Record<string, any> = {
        displayName: parsed.displayName,
        phone: parsed.phone || '',
        district: parsed.district,
        subCounty: parsed.subCounty || '',
        location: `${parsed.district}, Uganda`,
        updatedAt: Timestamp.now(),
      };

      if (canEditOrgLink) {
        updates.organisationId = nextOrgId;
        updates.organisationName = nextOrgName;
      }

      if (auth.currentUser && profile.uid !== 'guest-local') {
        await updateDoc(doc(db, 'users', profile.uid), updates).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`)
        );
      } else {
        saveGuestProfileData(updates);
      }

      try {
        localStorage.setItem(LOCATION_MODE_KEY, 'manual');
        localStorage.setItem(MANUAL_DISTRICT_KEY, parsed.district);
      } catch {
        // Ignore storage errors
      }

      setProfile({
        ...profile,
        ...updates,
      });

      if (parsed.district !== profile.district || weather?.locationSource === 'gps') {
        await selectDistrictLocation(parsed.district, { silent: true });
      }

      if (auth.currentUser && profile.uid !== 'guest-local') {
        await logAuditEvent({
          action: 'UPDATE_PROFILE',
          entityType: 'user',
          entityId: profile.uid,
          organisationId: nextOrgId || undefined,
          actorRole: profile.role,
          details: `Updated account settings (${parsed.district})`,
        });
      }

      setProfileSavedMsg('Account details updated.');
      addToast('Settings Saved', 'Your profile and district preferences are saved.', 'success');
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setProfileError(err.issues[0].message);
      } else {
        setProfileError(formatFriendlyFirestoreError(err, 'Unable to save account settings.'));
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLanguageChange = async (lang: SupportedLanguage) => {
    setSavingLang(true);
    try {
      if (auth.currentUser && profile.uid !== 'guest-local') {
        await updateDoc(doc(db, 'users', profile.uid), {
          preferredLanguage: lang,
          updatedAt: Timestamp.now(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`)
        );
      } else {
        saveGuestProfileData({ preferredLanguage: lang });
      }
      setProfile({ ...profile, preferredLanguage: lang });
      addToast('Language Updated', `Voice guidance set to ${lang}.`, 'success');
    } catch (err: any) {
      console.error('Language update error:', err);
      addToast('Update Failed', formatFriendlyFirestoreError(err, 'Unable to update voice guidance language.'), 'error');
    } finally {
      setSavingLang(false);
    }
  };

  return (
    <div className="space-y-5 pb-28 md:pb-10 font-sans">
      <div>
        <p className="text-xs font-medium text-muted">Account, Analytics & Alerts</p>
        <h1 className="text-2xl font-bold text-text-primary tracking-tight">Profile & Settings</h1>
      </div>

      {/* Account Summary Card */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-full bg-lime p-[2.5px] flex items-center justify-center shrink-0 overflow-hidden">
              <div className="w-full h-full rounded-full bg-[#111312] text-white font-bold text-sm flex items-center justify-center overflow-hidden">
                {settingsPhotoUrl && !settingsPhotoFailed ? (
                  <img
                    src={settingsPhotoUrl}
                    alt={profile.displayName || 'Profile'}
                    referrerPolicy="no-referrer"
                    onError={() => setSettingsPhotoFailed(true)}
                    className="block w-full h-full rounded-full object-cover"
                  />
                ) : (
                  (profile.displayName || 'TF')
                    .split(/\s+/)
                    .filter(Boolean)
                    .map((part) => part[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase() || <UserIcon size={18} />
                )}
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-text-primary">{profile.displayName || 'Tea Farmer'}</h2>
                <Badge variant="success">{(profile.role || 'farmer').replace(/_/g, ' ')}</Badge>
                {(!hasCloudAccount) ? (
                  <Badge variant="neutral">Browser Bucket</Badge>
                ) : (
                  <Badge variant="info">Google Synced</Badge>
                )}
              </div>
              <p className="text-xs text-muted truncate">
                {profile.email ? `${profile.email} · ` : ''}
                {profile.district || 'Kampala'}, Uganda
              </p>
              {profile.organisationName && (
                <p className="text-xs font-semibold text-primary">{profile.organisationName}</p>
              )}
            </div>
          </div>

          <div className="flex gap-2.5 text-center">
            <div className="px-4 py-2.5 rounded-2xl bg-background">
              <p className="text-base font-bold text-text-primary tabular-nums">{farms.length}</p>
              <p className="text-[11px] text-muted">Farms</p>
            </div>
            <div className="px-4 py-2.5 rounded-2xl bg-background">
              <p className="text-base font-bold text-text-primary tabular-nums">{observations.length}</p>
              <p className="text-[11px] text-muted">Scans</p>
            </div>
          </div>
        </div>

        {!hasCloudAccount && (
          <div className="pt-3 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-text-primary">Sign in with Google to Sync Cloud Buckets</p>
              <p className="text-xs text-muted">
                Connect your Google account to save leaf scan images, farms, and marketplace listings in Firebase Cloud Storage across devices.
              </p>
              {authError && <p className="text-xs font-semibold text-danger pt-1">{authError}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" variant="lime" onClick={signIn} disabled={signingIn}>
                <LogIn size={14} />
                <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Insights, Alerts & Field Shortcuts (Analytics & Alerts housed here) */}
      <Card className="divide-y divide-border p-0 overflow-hidden">
        <button
          type="button"
          onClick={() => navigate('/analytics')}
          className="w-full p-4 min-h-[60px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-accent text-primary flex items-center justify-center shrink-0">
              <BarChart2 size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-text-primary">Crop Health & Analytics</p>
              <p className="text-xs text-muted truncate">
                {observations.length} scan(s) · {pendingFollowUpsCount} pending follow-up(s)
              </p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => navigate('/alerts')}
          className="w-full p-4 min-h-[60px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-accent text-primary flex items-center justify-center shrink-0">
              <Bell size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-text-primary">Alerts & Advisories</p>
              <p className="text-xs text-muted truncate">
                Regional pest, disease, and district bulletins
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {alerts.length > 0 && <Badge variant="warning">{alerts.length}</Badge>}
            <ChevronRight size={18} className="text-muted" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/farms')}
          className="w-full p-4 min-h-[60px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-accent text-primary flex items-center justify-center shrink-0">
              <Sprout size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-text-primary">My Farms & Plots</p>
              <p className="text-xs text-muted truncate">Manage tea estates, clonal plots, and soil readings</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => navigate('/marketplace')}
          className="w-full p-4 min-h-[60px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-accent text-primary flex items-center justify-center shrink-0">
              <ShoppingBag size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-text-primary">Uganda Tea Marketplace</p>
              <p className="text-xs text-muted truncate">Green leaf, inputs, and farming equipment</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>

        <PWAInstallButton variant="row" />
      </Card>

      {/* Role-Gated Workspaces */}
      {canAccessOrg && (
        <Card className="divide-y divide-border p-0 overflow-hidden">
          <button
            type="button"
            onClick={() => navigate('/org')}
            className="w-full p-4 min-h-[60px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
          >
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-full bg-[#111312] text-lime dark:bg-lime dark:text-[#111312] flex items-center justify-center shrink-0">
                <Building2 size={18} />
              </div>
              <div>
                <p className="text-sm font-bold text-text-primary">ChaiQ Organisation Portal</p>
                <p className="text-xs text-muted">
                  Cases, farmer directory, field visits, and CSV/PDF reports
                </p>
              </div>
            </div>
            <ChevronRight size={18} className="text-muted shrink-0" />
          </button>
        </Card>
      )}

      {/* Editable Account & District Profile */}
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-text-primary">Account & Field Profile</h3>
          <p className="text-xs text-muted">
            Used for local weather alerts, marketplace listings, and cooperative linkage.
          </p>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-secondary">Full Name</label>
              <input
                type="text"
                required
                value={profileForm.displayName}
                onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })}
                className="w-full min-h-[44px] bg-background border border-transparent focus:border-primary/40 rounded-2xl px-3.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-secondary">Phone Number</label>
              <input
                type="tel"
                value={profileForm.phone}
                onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                placeholder="+256 7XX XXX XXX"
                className="w-full min-h-[44px] bg-background border border-transparent focus:border-primary/40 rounded-2xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-secondary">Tea District</label>
              <select
                value={profileForm.district}
                onChange={(e) => setProfileForm({ ...profileForm, district: e.target.value })}
                className="w-full min-h-[44px] bg-background border border-transparent focus:border-primary/40 rounded-2xl px-3.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                {UGANDA_TEA_DISTRICTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-secondary">Sub-County</label>
              <input
                type="text"
                value={profileForm.subCounty}
                onChange={(e) => setProfileForm({ ...profileForm, subCounty: e.target.value })}
                placeholder="e.g. Hakibale"
                className="w-full min-h-[44px] bg-background border border-transparent focus:border-primary/40 rounded-2xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-text-secondary">
              Cooperative / Organisation
            </label>
            {canEditOrgLink ? (
              <select
                value={profileForm.organisationId}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, organisationId: e.target.value })
                }
                className="w-full min-h-[44px] bg-background border border-transparent focus:border-primary/40 rounded-2xl px-3.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="">Independent Smallholder (No Organisation)</option>
                {organisations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.district})
                  </option>
                ))}
              </select>
            ) : (
              <div className="min-h-[44px] bg-background rounded-2xl px-3.5 flex items-center justify-between text-sm text-text-secondary">
                <span>{profile.organisationName || profile.organisationId || 'Assigned Organisation'}</span>
                <Badge variant="info">Assigned</Badge>
              </div>
            )}
          </div>

          {profileError && (
            <div className="p-3 rounded-2xl bg-rose-500/10 text-xs font-semibold text-danger flex items-center gap-2">
              <AlertCircle size={15} />
              <span>{profileError}</span>
            </div>
          )}

          {profileSavedMsg && (
            <div className="p-3 rounded-2xl bg-emerald-500/10 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 size={15} />
              <span>{profileSavedMsg}</span>
            </div>
          )}

          <div className="flex justify-end">
            <Button type="submit" disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Account Details'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Preferences: Theme, Language & Offline Queue */}
      <Card className="divide-y divide-border p-0 overflow-hidden">
        <div className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-background text-text-primary flex items-center justify-center shrink-0">
              <Sun size={17} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Appearance</p>
              <p className="text-xs text-muted">Field light or low-glare dark mode</p>
            </div>
          </div>
          <div className="flex items-center gap-1 bg-background p-1 rounded-full">
            {(
              [
                { id: 'light', label: 'Light', icon: Sun },
                { id: 'dark', label: 'Dark', icon: Moon },
                { id: 'system', label: 'Auto', icon: Monitor },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTheme(opt.id)}
                  className={cn(
                    'min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                    active
                      ? 'bg-surface text-text-primary shadow-xs'
                      : 'text-muted hover:text-text-primary'
                  )}
                >
                  <Icon size={13} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-background text-text-primary flex items-center justify-center shrink-0">
              <Languages size={17} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Voice Guidance Language</p>
              <p className="text-xs text-muted">Used when listening to treatment steps</p>
            </div>
          </div>
          <select
            aria-label="Voice Guidance Language"
            disabled={savingLang}
            value={profile.preferredLanguage || 'English'}
            onChange={(e) => handleLanguageChange(e.target.value as SupportedLanguage)}
            className="min-h-[40px] bg-background rounded-full px-3.5 text-xs font-semibold text-text-primary"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.name}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={cn(
                'w-9 h-9 rounded-full flex items-center justify-center shrink-0',
                isOnline
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              )}
            >
              {isOnline ? <Wifi size={17} /> : <WifiOff size={17} />}
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Offline Sync & Queue</p>
              <p className="text-xs text-muted">
                {isOnline ? 'Connected' : 'Offline mode'} ·{' '}
                <span className="tabular-nums">{pendingOfflineCount}</span> pending scan(s)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!isOnline || pendingOfflineCount === 0 || syncingOffline}
              onClick={syncOfflineQueue}
            >
              <RefreshCw size={14} className={syncingOffline ? 'animate-spin' : ''} />
              <span>{syncingOffline ? 'Syncing...' : 'Sync Now'}</span>
            </Button>

            {pendingOfflineCount > 0 &&
              (confirmClearQueue ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      await clearOfflineQueue();
                      setConfirmClearQueue(false);
                    }}
                  >
                    Confirm Clear
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmClearQueue(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmClearQueue(true)}
                  aria-label="Clear offline queue"
                >
                  <Trash2 size={14} className="text-danger" />
                </Button>
              ))}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Button variant="outline" fullWidth onClick={onRestartOnboarding}>
          <Sparkles size={16} />
          <span>View App Walkthrough</span>
        </Button>
        {hasCloudAccount ? (
          <Button variant="danger" fullWidth onClick={signOut}>
            <LogOut size={16} />
            <span>Sign Out</span>
          </Button>
        ) : (
          <Button variant="lime" fullWidth onClick={signIn} disabled={signingIn}>
            <LogIn size={16} />
            <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
          </Button>
        )}
      </div>
    </div>
  );
}

// --- Responsive App Shell ---

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, setProfile, loading, profileLoading, signingIn, error, isOnline, weather, signIn, signOut, syncOfflineQueue } =
    useAuth();
  const { farms, plotsByFarm, observations, followUps, alerts, organisations } = useFarmData();

  const [shellProfileImageFailed, setShellProfileImageFailed] = useState(false);
  const hasCloudAccount = Boolean(
    user &&
      (!user.isAnonymous ||
        Boolean(user.email) ||
        user.providerData.some((provider) => provider.providerId === 'google.com'))
  );
  const shellProfilePhotoUrl = resolveProfilePhotoUrl(user, profile);

  useEffect(() => {
    setShellProfileImageFailed(false);
  }, [shellProfilePhotoUrl, isOnline]);

  const [showOnboarding, setShowOnboarding] = useState(
    () => localStorage.getItem('chaiq_onboarding_done') !== 'true'
  );
  const [scanOpen, setScanOpen] = useState(false);
  const [scanFarmId, setScanFarmId] = useState<string | null>(null);
  const [autoOpenSoil, setAutoOpenSoil] = useState(false);
  const [selectedObservation, setSelectedObservation] = useState<CropObservation | null>(null);

  if (loading || (user && profileLoading && !profile)) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader variant="app" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6 text-center">
        <Card className="p-6 max-w-sm space-y-3">
          <p className="text-sm font-bold text-text-primary">Initializing Account</p>
          <p className="text-xs text-muted">{error || 'Waiting for your profile record to sync.'}</p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <Button size="sm" onClick={() => window.location.reload()}>
              Retry
            </Button>
            {user && (
              <Button size="sm" variant="outline" onClick={signOut}>
                Sign Out
              </Button>
            )}
          </div>
        </Card>
      </div>
    );
  }

  const canAccessOrg =
    profile.role === 'field_officer' ||
    profile.role === 'org_admin' ||
    profile.role === 'super_admin';

  const activeWorkspace = location.pathname.startsWith('/org') ? 'org' : 'farmer';

  const mobileRouteTitle = (() => {
    if (location.pathname.startsWith('/analytics')) return 'Crop Health';
    if (location.pathname.startsWith('/farms')) return 'My Farms & Plots';
    if (location.pathname.startsWith('/marketplace')) return 'Tea Marketplace';
    if (location.pathname.startsWith('/alerts')) return 'Alerts & Advisories';
    if (location.pathname.startsWith('/settings')) return 'Profile & Settings';
    if (location.pathname.startsWith('/org')) return 'Organisation';
    return 'ChaiQ';
  })();

  const isHomeRoute = location.pathname === '/';

  const openScanner = (obs: CropObservation | null = null, farmId: string | null = null) => {
    setSelectedObservation(obs);
    setScanFarmId(farmId);
    setScanOpen(true);
  };

  const openSoilReadings = () => {
    setAutoOpenSoil(true);
    navigate('/farms');
  };

  const completeOnboarding = () => {
    localStorage.setItem('chaiq_onboarding_done', 'true');
    setShowOnboarding(false);
  };

  return (
    <div className="min-h-screen bg-background text-text-primary font-sans">
      {showOnboarding && <Onboarding onComplete={completeOnboarding} />}

      {/* Mobile Compact Sticky App Bar */}
      <header className="md:hidden sticky top-0 z-30 h-11 bg-background/90 backdrop-blur-md px-4 flex items-center justify-between gap-2 no-print">
        {isHomeRoute ? (
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center cursor-pointer"
          >
            <Logo size="sm" showText />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate('/')}
            aria-label="Back to Home"
            className="min-h-[40px] min-w-[40px] -ml-1 rounded-full flex items-center justify-center text-text-primary hover:bg-surface-muted active:scale-95 transition-transform cursor-pointer"
          >
            <ChevronLeft size={20} />
          </button>
        )}

        {!isHomeRoute && (
          <span className="text-sm font-bold text-text-primary truncate">{mobileRouteTitle}</span>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          {!isOnline && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-200 text-[10px] font-bold">
              <WifiOff size={11} />
              <span>Offline</span>
            </span>
          )}
          {!hasCloudAccount && (
            <button
              type="button"
              onClick={signIn}
              disabled={signingIn}
              className="h-8 px-2.5 rounded-full bg-lime text-[#111312] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-lime-hover disabled:opacity-60"
            >
              <LogIn size={12} />
              <span>{signingIn ? '...' : 'Google'}</span>
            </button>
          )}
          <ThemeToggleButton className="w-9 h-9" />
          <button
            type="button"
            onClick={() => navigate('/alerts')}
            aria-label="Open Alerts"
            className="relative w-9 h-9 rounded-full bg-surface text-text-secondary hover:text-text-primary flex items-center justify-center cursor-pointer"
          >
            <Bell size={16} />
            {alerts.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-lime border border-[#111312]" />
            )}
          </button>
        </div>
      </header>

      {/* Desktop Top Navigation Bar (Clean 3-Zone Contract) */}
      <header className="hidden md:block sticky top-0 z-30 bg-background/90 backdrop-blur-md border-b border-border no-print">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="cursor-pointer text-left"
            >
              <Logo size="sm" showText />
            </button>

            {canAccessOrg && (
              <div className="flex items-center gap-1 bg-surface p-1 rounded-full">
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className={cn(
                    'px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0',
                    activeWorkspace === 'farmer'
                      ? 'bg-[#111312] text-white dark:bg-lime dark:text-[#111312]'
                      : 'text-muted hover:text-text-primary'
                  )}
                >
                  Farmer
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/org')}
                  className={cn(
                    'px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0',
                    activeWorkspace === 'org'
                      ? 'bg-[#111312] text-white dark:bg-lime dark:text-[#111312]'
                      : 'text-muted hover:text-text-primary'
                  )}
                >
                  Organisation
                </button>
              </div>
            )}
          </div>

          {activeWorkspace === 'farmer' && (
            <nav className="flex items-center gap-6">
              {[
                { label: 'Home', path: '/' },
                { label: 'My Farms', path: '/farms' },
                { label: 'Analytics', path: '/analytics' },
                { label: 'Marketplace', path: '/marketplace' },
                { label: 'Profile', path: '/settings' },
              ].map((item) => {
                const active = location.pathname === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => navigate(item.path)}
                    className={cn(
                      'py-1.5 text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors border-b-2',
                      active
                        ? 'text-text-primary border-lime'
                        : 'text-muted border-transparent hover:text-text-primary'
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="compact" />
            <ThemeToggleButton />
            {!hasCloudAccount ? (
              <Button size="sm" variant="outline" onClick={signIn} disabled={signingIn}>
                <LogIn size={14} />
                <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
              </Button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/settings')}
                aria-label="Google Account Settings"
                className="h-10 pl-1.5 pr-3 rounded-full bg-surface border border-border hover:bg-surface-muted inline-flex items-center gap-2 text-xs font-semibold text-text-primary cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#111312] text-lime flex items-center justify-center overflow-hidden shrink-0">
                  {shellProfilePhotoUrl && !shellProfileImageFailed ? (
                    <img
                      src={shellProfilePhotoUrl}
                      alt={profile.displayName}
                      referrerPolicy="no-referrer"
                      onError={() => setShellProfileImageFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <UserIcon size={13} />
                  )}
                </span>
                <span className="max-w-[110px] truncate">{profile.displayName.split(' ')[0]}</span>
              </button>
            )}
            <Button size="sm" variant="lime" onClick={() => openScanner(null)}>
              <Camera size={15} />
              <span>Scan leaf</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        className={cn(
          'mx-auto px-4 sm:px-6 py-4 sm:py-7',
          activeWorkspace === 'farmer' ? 'max-w-3xl lg:max-w-6xl' : 'max-w-7xl'
        )}
      >
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                onOpenScan={() => openScanner(null)}
                onOpenSoilReadings={openSoilReadings}
              />
            }
          />
          <Route
            path="/analytics"
            element={
              <FarmerAnalyticsView
                observations={observations}
                followUps={followUps}
                alerts={alerts}
                farms={farms}
                weather={weather}
                onOpenObservation={(obs) => openScanner(obs)}
                onNavigateAlerts={() => navigate('/alerts')}
                onNavigateEditSoil={openSoilReadings}
                onStartScan={() => openScanner(null)}
              />
            }
          />
          <Route
            path="/farms"
            element={
              <FarmerFarmsView
                profile={profile}
                farms={farms}
                plotsByFarm={plotsByFarm}
                organisations={organisations}
                weather={weather}
                onProfileUpdated={(updated) => setProfile(updated)}
                onScanFarm={(farmId) => openScanner(null, farmId)}
                autoOpenSoil={autoOpenSoil}
                onSoilOpened={() => setAutoOpenSoil(false)}
              />
            }
          />
          <Route
            path="/marketplace"
            element={<Marketplace defaultDistrict={profile.district || 'Kampala'} />}
          />
          <Route path="/alerts" element={<AlertsPage />} />
          <Route
            path="/settings"
            element={
              <SettingsPage
                onRestartOnboarding={() => {
                  localStorage.removeItem('chaiq_onboarding_done');
                  setShowOnboarding(true);
                }}
              />
            }
          />
          <Route
            path="/org"
            element={
              canAccessOrg ? (
                <OrganisationPortal profile={profile} organisations={organisations} />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {/* Mobile Circular Icon Navigation Dock */}
      <nav
        aria-label="Primary Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-background/92 backdrop-blur-md h-[72px] px-4 flex items-center justify-around no-print"
      >
        {[
          { label: 'Home', path: '/', icon: HomeIcon },
          { label: 'Farms', path: '/farms', icon: Sprout },
          { label: 'Scan', path: '__scan__', icon: ScanLine },
          { label: 'Market', path: '/marketplace', icon: ShoppingBag },
          { label: 'Profile', path: '/settings', icon: UserIcon },
        ].map((item) => {
          const Icon = item.icon;
          const isScan = item.path === '__scan__';
          const isProfileActive =
            item.path === '/settings' &&
            (location.pathname === '/settings' ||
              location.pathname === '/analytics' ||
              location.pathname === '/alerts');
          const active = !isScan && (location.pathname === item.path || isProfileActive);

          return (
            <button
              key={item.path}
              type="button"
              aria-label={item.label}
              onClick={() => (isScan ? openScanner(null) : navigate(item.path))}
              className={cn(
                'relative w-12 h-12 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer',
                active
                  ? 'bg-lime text-[#111312] shadow-xs'
                  : isScan
                  ? 'bg-[#111312] text-lime dark:bg-white dark:text-[#111312]'
                  : 'bg-surface text-text-primary hover:bg-surface-muted'
              )}
            >
              {item.path === '/settings' && shellProfilePhotoUrl && !shellProfileImageFailed ? (
                <img
                  src={shellProfilePhotoUrl}
                  alt="Profile"
                  referrerPolicy="no-referrer"
                  onError={() => setShellProfileImageFailed(true)}
                  className="w-full h-full rounded-full object-cover"
                />
              ) : (
                <Icon size={20} strokeWidth={active ? 2.4 : 2} />
              )}
              {item.path === '/settings' && alerts.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-danger" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Full-Screen Scan & Result Bottom-Sheet Overlay */}
      {scanOpen && (
        <ScanView
          profile={profile}
          farms={farms}
          plotsByFarm={plotsByFarm}
          isOnline={isOnline}
          initialObservation={selectedObservation}
          initialFarmId={scanFarmId}
          onClose={() => {
            setScanOpen(false);
            setSelectedObservation(null);
            setScanFarmId(null);
          }}
          onSyncPending={syncOfflineQueue}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ErrorBoundary>
        <AuthProvider>
          <FarmDataProvider>
            <BrowserRouter>
              <AppShell />
            </BrowserRouter>
          </FarmDataProvider>
        </AuthProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}
