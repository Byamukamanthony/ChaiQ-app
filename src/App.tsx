import React, {
  Component,
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
  LogIn,
  LogOut,
  MapPin,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  ScanLine,
  Settings as SettingsIcon,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sprout,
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
  getDoc,
  getRedirectResult,
  googleProvider,
  limit,
  onAuthStateChanged,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  signInAnonymously,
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
import { fetchLiveWeather } from './lib/weatherService';
import { analyzeAndSaveObservation } from './lib/diagnosisEngine';
import {
  clearQueuedObservations,
  listQueuedObservations,
  removeQueuedObservation,
} from './lib/offlineQueue';
import { SUPPORTED_LANGUAGES, UGANDA_TEA_DISTRICTS } from './lib/ugandaData';
import { logAuditEvent } from './lib/auditService';
import { cn } from './lib/utils';

import Button from './components/Button';
import Card from './components/Card';
import Badge from './components/Badge';
import Chip from './components/Chip';
import Loader from './components/Loader';
import Logo from './components/Logo';
import Skeleton from './components/Skeleton';
import Onboarding from './components/Onboarding';
import Marketplace from './components/Marketplace';
import FarmerFarmsView from './components/farmer/FarmerFarmsView';
import FarmerAnalyticsView from './components/farmer/FarmerAnalyticsView';
import ScanView from './components/farmer/ScanView';
import OrganisationPortal from './components/org/OrganisationPortal';
import AdminConsole from './components/admin/AdminConsole';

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
  error: string | null;
  isOnline: boolean;
  coords: { lat: number; lon: number } | null;
  weather: WeatherData | null;
  pendingOfflineCount: number;
  syncingOffline: boolean;
  syncOfflineQueue: () => Promise<void>;
  clearOfflineQueue: () => Promise<void>;
  refreshWeather: () => Promise<void>;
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
        'w-10 h-10 rounded-xl bg-surface border border-border text-text-secondary hover:text-text-primary hover:bg-surface-muted flex items-center justify-center transition-colors cursor-pointer shrink-0',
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

function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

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
    getRedirectResult(auth).catch((err) => {
      setError(`Sign-in redirect failed: ${err.message}`);
    });

    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      setUser(currentUser);

      if (!currentUser) {
        setProfile(null);
        setProfileLoading(false);
        try {
          // Create a persistent, private anonymous session so farmers enter directly
          // without a sign-in screen. Firestore still receives an authenticated UID.
          await signInAnonymously(auth);
        } catch (err: any) {
          // Temporary guest fallback: allow the farmer workspace to open even when
          // Firebase Authentication is unavailable. Cloud data remains unavailable
          // until a Firebase session/backend is configured.
          console.warn('Starting ChaiQ in temporary guest mode:', err);
          const guestProfile: UserProfile = {
            uid: 'guest-local',
            displayName: 'Guest Farmer',
            email: '',
            role: 'farmer',
            organisationId: '',
            district: 'Kabarole',
            location: 'Kabarole, Uganda',
            preferredLanguage: 'English',
            subscription: 'Free',
            farmHealth: 90,
            credits: 10,
            status: 'active',
            createdAt: new Date().toISOString(),
          };
          setProfile(guestProfile);
          setProfileLoading(false);
          setLoading(false);
        }
        return;
      }

      setLoading(false);
      setProfileLoading(true);
      const profileRef = doc(db, 'users', currentUser.uid);

      try {
        const snap = await getDoc(profileRef);
        if (!snap.exists()) {
          const isPrimaryAdminEmail =
            currentUser.email === 'anthonykuc8@gmail.com' && currentUser.emailVerified;

          const newProfile: UserProfile = {
            uid: currentUser.uid,
            displayName: (currentUser.displayName || 'Tea Farmer').slice(0, 100),
            email: currentUser.email || '',
            role: isPrimaryAdminEmail ? 'super_admin' : 'farmer',
            organisationId: '',
            district: 'Kabarole',
            location: 'Kabarole, Uganda',
            preferredLanguage: 'English',
            subscription: 'Free',
            farmHealth: 90,
            credits: 10,
            status: 'active',
            createdAt: Timestamp.now(),
          };
          await setDoc(profileRef, newProfile);
          setProfile(newProfile);
        } else {
          setProfile(snap.data() as UserProfile);
        }

        unsubProfile = onSnapshot(
          profileRef,
          (liveSnap) => {
            if (liveSnap.exists()) {
              setProfile(liveSnap.data() as UserProfile);
            }
          },
          (err) => {
            console.warn('Live profile listener warning:', err);
          }
        );
      } catch (err: any) {
        console.error('Failed to load or initialize profile:', err);
        setError('Unable to load your ChaiQ profile. Please check your connection.');
      } finally {
        setProfileLoading(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const refreshWeather = useCallback(async () => {
    if (!profile) return;
    const data = await fetchLiveWeather(profile.district || 'Kabarole', coords);
    if (data) setWeather(data);
  }, [profile?.district, coords]);

  // Optional device geolocation (only when granted) + Weather refresh
  useEffect(() => {
    if (!user || !profile) return;
    let active = true;

    const loadWeather = async (c?: { lat: number; lon: number } | null) => {
      const data = await fetchLiveWeather(profile.district || 'Kabarole', c);
      if (active && data) setWeather(data);
    };

    loadWeather(coords);

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!active) return;
          const nextCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          setCoords(nextCoords);
          loadWeather(nextCoords);
        },
        () => {
          // Fallback to district coordinates on backend
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
      );
    }

    return () => {
      active = false;
    };
  }, [user, profile?.uid, profile?.district]);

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

  const signIn = async () => {
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      if (err.code === 'auth/popup-blocked') {
        setError('Sign-in popup was blocked. Try "Use Redirect Sign-In" below.');
      } else {
        setError(err?.message || 'Unable to sign in.');
      }
    }
  };

  const signInRedirect = async () => {
    setError(null);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err: any) {
      setError(err?.message || 'Redirect sign-in failed.');
    }
  };

  const signOut = async () => {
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
        error,
        isOnline,
        coords,
        weather,
        pendingOfflineCount,
        syncingOffline,
        syncOfflineQueue,
        clearOfflineQueue,
        refreshWeather,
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
    if (!profile?.uid || profile.uid === 'guest-local') {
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
        console.warn('Farms listener error:', err);
        setDataLoading(false);
      }
    );

    const unsubObs = onSnapshot(
      query(collection(db, 'observations'), where('farmerId', '==', profile.uid), limit(50)),
      (snap) => {
        setObservations(
          sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CropObservation)))
        );
      },
      (err) => console.warn('Observations listener error:', err)
    );

    const unsubFollowUps = onSnapshot(
      query(collection(db, 'followUps'), where('farmerId', '==', profile.uid), limit(50)),
      (snap) => {
        setFollowUps(
          sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FollowUpRecord)))
        );
      },
      (err) => console.warn('Follow-ups listener error:', err)
    );

    const unsubAlerts = onSnapshot(
      query(collection(db, 'alerts'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => setAlerts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AlertItem))),
      (err) => console.warn('Alerts listener error:', err)
    );

    const unsubOrgs = onSnapshot(
      query(collection(db, 'organisations'), orderBy('name', 'asc')),
      (snap) => setOrganisations(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Organisation))),
      (err) => console.warn('Organisations listener error:', err)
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
        (err) => console.warn(`Plots listener (${farm.id}):`, err)
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [farms]);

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
    clamped >= 75 ? 'stroke-primary' : clamped >= 50 ? 'stroke-warning' : 'stroke-danger';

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
  const { signIn, signInRedirect, loading, error } = useAuth();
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
          <Button size="lg" fullWidth onClick={signIn}>
            <LogIn size={18} />
            <span>Continue with Google</span>
          </Button>
          <Button size="md" variant="outline" fullWidth onClick={signInRedirect}>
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
    profile,
    weather,
    isOnline,
    pendingOfflineCount,
    syncingOffline,
    syncOfflineQueue,
    refreshWeather,
    addToast,
  } = useAuth();
  const { farms, plotsByFarm, observations, followUps, dataLoading } = useFarmData();
  const [refreshingWeather, setRefreshingWeather] = useState(false);

  const cropHealthRows = useMemo(() => {
    const rows: { id: string; title: string; subtitle: string; health: number }[] = [];
    farms.forEach((farm) => {
      const plots = plotsByFarm[farm.id] || [];
      if (plots.length > 0) {
        plots.forEach((plot) => {
          rows.push({
            id: plot.id,
            title: plot.teaVariety,
            subtitle: `${plot.growthStage || 'Plucking Table'} · ${farm.name}`,
            health: plot.healthScore ?? farm.healthScore ?? 88,
          });
        });
      } else {
        rows.push({
          id: farm.id,
          title: farm.name,
          subtitle: `${farm.district} · ${farm.acreage} acres`,
          health: farm.healthScore ?? 88,
        });
      }
    });
    return rows;
  }, [farms, plotsByFarm]);

  if (!profile) return null;

  const canAccessOrg =
    profile.role === 'field_officer' ||
    profile.role === 'org_admin' ||
    profile.role === 'super_admin';
  const canAccessAdmin = profile.role === 'super_admin';

  const firstName = profile.displayName.split(' ')[0] || 'Farmer';
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
  const todayLabel = new Date().toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const primaryFarm = farms[0];
  const soilMoisture = primaryFarm?.soilMoisture ?? 38;
  const soilPh = primaryFarm?.soilPh ?? 5.4;
  const nitrogenLevel = primaryFarm?.nitrogenLevel || 'Good';
  const districtTemp = weather?.tempC ?? 22;

  const pendingFollowUps = followUps.filter((f) => f.outcome === 'Pending').length;
  const latestHighRisk = observations.find((o) => o.severity === 'High');

  const insightText = latestHighRisk
    ? `${latestHighRisk.diseaseName} reported recently. Inspect adjacent bushes and complete follow-up due ${latestHighRisk.followUpDate || 'soon'}.`
    : pendingFollowUps > 0
    ? `You have ${pendingFollowUps} pending post-treatment follow-up check(s). Log recovery updates to keep plot health accurate.`
    : soilMoisture < 35
    ? `Moisture on ${primaryFarm?.name || 'your primary farm'} is ${soilMoisture}%. Apply mulch along feeder rows to conserve topsoil water.`
    : soilPh < 4.5 || soilPh > 5.8
    ? `Soil pH (${soilPh}) is outside the optimal 4.5–5.8 tea range. Review fertilizer acidity with your extension officer.`
    : weather?.advice ||
      'Morning mist across Uganda highlands can increase Blister Blight risk. Prioritize plucking mature shoots early.';

  const initials = profile.displayName
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleRefreshTemp = async () => {
    setRefreshingWeather(true);
    try {
      await refreshWeather();
      addToast('Weather Updated', `Refreshed local forecast for ${profile.district || 'Kabarole'}.`, 'info');
    } finally {
      setRefreshingWeather(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 pb-28 md:pb-10 font-sans">
      {/* Screen 1 Header: Date + Greeting + Avatar */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted">{todayLabel}</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">
            {greeting}, {firstName}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => navigate('/farms')}
          aria-label="Farmer profile and farms"
          className="w-11 h-11 rounded-full bg-accent border border-primary/20 text-primary font-bold text-sm flex items-center justify-center shrink-0 hover:bg-primary/15 active:scale-95 transition-all cursor-pointer"
        >
          {initials || <UserIcon size={18} />}
        </button>
      </div>

      {/* Mobile App Quick-Launch Rail */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar md:hidden pb-0.5">
        <button
          type="button"
          onClick={() => navigate('/farms')}
          className="min-h-[40px] px-3.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
        >
          <Sprout size={14} className="text-primary" />
          <span>My Farms ({farms.length})</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/marketplace')}
          className="min-h-[40px] px-3.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
        >
          <ShoppingBag size={14} className="text-primary" />
          <span>Marketplace</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/analytics')}
          className="min-h-[40px] px-3.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
        >
          <BarChart2 size={14} className="text-primary" />
          <span>Follow-ups{pendingFollowUps > 0 ? ` (${pendingFollowUps})` : ''}</span>
        </button>
        {canAccessOrg && (
          <button
            type="button"
            onClick={() => navigate('/org')}
            className="min-h-[40px] px-3.5 rounded-xl bg-primary/10 border border-primary/25 text-xs font-semibold text-primary inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
          >
            <Building2 size={14} />
            <span>Organisation</span>
          </button>
        )}
        {canAccessAdmin && (
          <button
            type="button"
            onClick={() => navigate('/admin')}
            className="min-h-[40px] px-3.5 rounded-xl bg-dark-card text-white border border-border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
          >
            <ShieldCheck size={14} />
            <span>Admin</span>
          </button>
        )}
      </div>

      {/* Offline / Pending Sync Notice */}
      {(!isOnline || pendingOfflineCount > 0) && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-100 font-medium">
            <WifiOff size={16} className="shrink-0 text-amber-700 dark:text-amber-300" />
            <span>
              {!isOnline
                ? `Offline mode active. ${pendingOfflineCount} observation(s) saved locally.`
                : `${pendingOfflineCount} offline scan(s) ready to sync.`}
            </span>
          </div>
          {isOnline && pendingOfflineCount > 0 && (
            <Button size="sm" onClick={syncOfflineQueue} disabled={syncingOffline}>
              <RefreshCw size={14} className={syncingOffline ? 'animate-spin' : ''} />
              <span>{syncingOffline ? 'Syncing...' : 'Sync Now'}</span>
            </Button>
          )}
        </div>
      )}

      {/* Screen 1 Green Weather Gradient Banner */}
      <div className="rounded-2xl bg-gradient-to-br from-[#67AE3C] via-[#4D9438] to-[#2A6F3B] text-white p-5 space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-white/90">
              <MapPin size={13} />
              <span>{weather?.location || `${profile.district || 'Kabarole'}, Uganda`}</span>
            </div>
            <p className="text-4xl font-bold tracking-tight tabular-nums">{districtTemp}°C</p>
            <p className="text-xs font-medium text-white/90">
              {weather?.condition || 'Partly Cloudy'}
            </p>
          </div>

          <div className="space-y-1.5 text-right text-xs font-semibold text-white/95 pt-1">
            <div className="inline-flex items-center justify-end gap-1.5 w-full tabular-nums">
              <Droplets size={14} />
              <span>{weather?.humidity ?? 72}%</span>
            </div>
            <div className="inline-flex items-center justify-end gap-1.5 w-full tabular-nums">
              <Wind size={14} />
              <span>{weather?.windKph ?? 11} km/h</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-white/90 pt-2 border-t border-white/15 leading-relaxed">
          {weather?.advice ||
            'Check tender shoots after morning dew before starting foliar sprays.'}
        </p>
      </div>

      {/* Screen 1 Soil / Field Status 2x2 Interactive Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-text-primary">Field Status</h2>
          <button
            type="button"
            onClick={onOpenSoilReadings}
            className="text-xs font-semibold text-primary hover:underline cursor-pointer"
          >
            {primaryFarm ? 'Update Soil Readings' : 'Farms & Plots'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Card onClick={onOpenSoilReadings} className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <Droplets size={13} className="text-primary" />
              <span>Moisture</span>
            </div>
            <p className="text-xl font-bold text-text-primary tabular-nums">{soilMoisture}%</p>
            <Badge variant={soilMoisture < 35 ? 'warning' : 'success'}>
              {soilMoisture < 35 ? 'Low Level' : 'Optimal'}
            </Badge>
          </Card>

          <Card onClick={onOpenSoilReadings} className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <FlaskConical size={13} className="text-primary" />
              <span>pH Level</span>
            </div>
            <p className="text-xl font-bold text-text-primary tabular-nums">{soilPh}</p>
            <Badge variant={soilPh >= 4.5 && soilPh <= 5.8 ? 'success' : 'warning'}>
              {soilPh >= 4.5 && soilPh <= 5.8 ? 'Optimal' : 'Check Lime'}
            </Badge>
          </Card>

          <Card onClick={onOpenSoilReadings} className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <Sprout size={13} className="text-primary" />
              <span>Nitrogen</span>
            </div>
            <p className="text-xl font-bold text-text-primary">{nitrogenLevel}</p>
            <Badge variant={nitrogenLevel === 'Low' ? 'warning' : 'success'}>
              {nitrogenLevel === 'Low' ? 'Top-dress' : 'Good'}
            </Badge>
          </Card>

          <Card onClick={handleRefreshTemp} className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Thermometer size={13} className="text-primary" />
                <span>Temp</span>
              </span>
              <RefreshCw size={11} className={refreshingWeather ? 'animate-spin text-primary' : 'text-muted'} />
            </div>
            <p className="text-xl font-bold text-text-primary tabular-nums">{districtTemp}°C</p>
            <Badge variant="info">{weather?.condition || 'Normal'}</Badge>
          </Card>
        </div>
      </div>

      {/* Screen 1 Dark Charcoal Insight Card */}
      <div className="rounded-2xl bg-dark-card border border-transparent dark:border-border text-white p-4 flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-white/10 text-amber-300 flex items-center justify-center shrink-0">
          <Sparkles size={18} />
        </div>
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold">Insight</span>
            <button
              type="button"
              onClick={() => navigate('/analytics')}
              className="text-[11px] font-semibold text-amber-300 hover:underline cursor-pointer"
            >
              Details →
            </button>
          </div>
          <p className="text-xs text-white/80 leading-relaxed">{insightText}</p>
        </div>
      </div>

      {/* Screen 1 Crop Health Cards */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-text-primary">Crop Health</h2>
          <button
            type="button"
            onClick={() => navigate('/farms')}
            className="text-xs font-semibold text-primary hover:underline cursor-pointer"
          >
            View All
          </button>
        </div>

        {dataLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-20 rounded-2xl" />
          </div>
        ) : cropHealthRows.length === 0 ? (
          <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
                <Leaf size={20} />
              </div>
              <div>
                <p className="text-sm font-bold text-text-primary">Register your first tea farm</p>
                <p className="text-xs text-muted">
                  Link your district, acreage, and tea clones to track plot health.
                </p>
              </div>
            </div>
            <Button size="sm" onClick={() => navigate('/farms')}>
              <Plus size={15} />
              <span>Add Farm</span>
            </Button>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {cropHealthRows.slice(0, 4).map((row) => (
              <Card
                key={row.id}
                onClick={() => navigate('/farms')}
                className="p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
                    <Sprout size={20} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-text-primary truncate">{row.title}</p>
                    <p className="text-xs text-muted truncate">{row.subtitle}</p>
                  </div>
                </div>
                <HealthRing percent={row.health} />
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Quick Tools Row: ChaiQ Scan + Marketplace (explicitly retained) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card onClick={onOpenScan} className="p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary text-white flex items-center justify-center shrink-0">
              <Camera size={18} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">ChaiQ Leaf Scan</p>
              <p className="text-xs text-muted">Capture photo or queue offline</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted" />
        </Card>

        <Card
          onClick={() => navigate('/marketplace')}
          className="p-4 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
              <ShoppingBag size={18} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Uganda Tea Marketplace</p>
              <p className="text-xs text-muted">Buy inputs or list green leaf (UGX)</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted" />
        </Card>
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
    region: profile?.district || 'Kabarole',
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
      const docRef = await addDoc(collection(db, 'alerts'), payload);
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
        region: profile.district || 'Kabarole',
      });
      addToast('Alert Published', 'Farmers in the selected district can now view this advisory.', 'success');
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFormError(err.issues[0].message);
      } else {
        setFormError(err?.message || 'Unable to publish alert.');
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
          <Button size="sm" onClick={() => setShowCreateModal(true)}>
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
    profile,
    setProfile,
    isOnline,
    pendingOfflineCount,
    syncingOffline,
    syncOfflineQueue,
    clearOfflineQueue,
    signOut,
    addToast,
  } = useAuth();
  const { farms, observations, organisations } = useFarmData();
  const { theme, setTheme } = useTheme();
  const [savingLang, setSavingLang] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null);
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);

  const [profileForm, setProfileForm] = useState({
    displayName: profile?.displayName || '',
    phone: profile?.phone || '',
    district: profile?.district || 'Kabarole',
    subCounty: profile?.subCounty || '',
    organisationId: profile?.organisationId || '',
  });

  useEffect(() => {
    if (!profile) return;
    setProfileForm({
      displayName: profile.displayName || '',
      phone: profile.phone || '',
      district: profile.district || 'Kabarole',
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
  const canAccessAdmin = profile.role === 'super_admin';
  const canEditOrgLink = profile.role === 'farmer' || profile.role === 'super_admin';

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

      await updateDoc(doc(db, 'users', profile.uid), updates);
      setProfile({
        ...profile,
        ...updates,
      });

      await logAuditEvent({
        action: 'UPDATE_PROFILE',
        entityType: 'user',
        entityId: profile.uid,
        organisationId: nextOrgId || undefined,
        actorRole: profile.role,
        details: `Updated account settings (${parsed.district})`,
      });

      setProfileSavedMsg('Account details updated.');
      addToast('Settings Saved', 'Your profile and district preferences are saved.', 'success');
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setProfileError(err.issues[0].message);
      } else {
        setProfileError(err?.message || 'Unable to save account settings.');
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLanguageChange = async (lang: SupportedLanguage) => {
    setSavingLang(true);
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        preferredLanguage: lang,
        updatedAt: Timestamp.now(),
      });
      setProfile({ ...profile, preferredLanguage: lang });
      addToast('Language Updated', `Voice guidance set to ${lang}.`, 'success');
    } catch (err: any) {
      console.error('Language update error:', err);
      addToast('Update Failed', err?.message || 'Unable to update voice guidance language.', 'error');
    } finally {
      setSavingLang(false);
    }
  };

  return (
    <div className="space-y-5 pb-28 md:pb-10 font-sans">
      <div>
        <p className="text-xs font-medium text-muted">Account & Preferences</p>
        <h1 className="text-2xl font-bold text-text-primary tracking-tight">Settings</h1>
      </div>

      {/* Account Summary Card */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-text-primary">{profile.displayName}</h2>
            <Badge variant="success">{profile.role.replace('_', ' ')}</Badge>
          </div>
          <p className="text-xs text-muted">
            {profile.email} · {profile.district || 'Kabarole'}, Uganda
          </p>
          {profile.organisationName && (
            <p className="text-xs font-semibold text-primary">{profile.organisationName}</p>
          )}
        </div>

        <div className="flex gap-3 text-center">
          <div className="px-3.5 py-2 rounded-xl bg-background border border-border">
            <p className="text-base font-bold text-text-primary tabular-nums">{farms.length}</p>
            <p className="text-[11px] text-muted">Farms</p>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-background border border-border">
            <p className="text-base font-bold text-text-primary tabular-nums">{observations.length}</p>
            <p className="text-[11px] text-muted">Scans</p>
          </div>
        </div>
      </Card>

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
                className="w-full min-h-[44px] bg-background border border-border rounded-xl px-3.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-secondary">Phone Number</label>
              <input
                type="tel"
                value={profileForm.phone}
                onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                placeholder="+256 7XX XXX XXX"
                className="w-full min-h-[44px] bg-background border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-secondary">Tea District</label>
              <select
                value={profileForm.district}
                onChange={(e) => setProfileForm({ ...profileForm, district: e.target.value })}
                className="w-full min-h-[44px] bg-background border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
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
                className="w-full min-h-[44px] bg-background border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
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
                className="w-full min-h-[44px] bg-background border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">Independent Smallholder (No Organisation)</option>
                {organisations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.district})
                  </option>
                ))}
              </select>
            ) : (
              <div className="min-h-[44px] bg-background border border-border rounded-xl px-3.5 flex items-center justify-between text-sm text-text-secondary">
                <span>{profile.organisationName || profile.organisationId || 'Assigned Organisation'}</span>
                <Badge variant="info">Managed by Admin</Badge>
              </div>
            )}
          </div>

          {profileError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-danger flex items-center gap-2">
              <AlertCircle size={15} />
              <span>{profileError}</span>
            </div>
          )}

          {profileSavedMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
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

      {/* Farmer Navigation */}
      <Card className="divide-y divide-border p-0 overflow-hidden">
        <button
          type="button"
          onClick={() => navigate('/farms')}
          className="w-full p-4 min-h-[56px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
              <Sprout size={18} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">My Farms & Plots</p>
              <p className="text-xs text-muted">Manage tea estates, clonal plots, and soil readings</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => navigate('/marketplace')}
          className="w-full p-4 min-h-[56px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
              <ShoppingBag size={18} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Uganda Tea Marketplace</p>
              <p className="text-xs text-muted">Green leaf, inputs, and farming equipment</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => navigate('/analytics')}
          className="w-full p-4 min-h-[56px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
              <BarChart2 size={18} />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Diagnosis History & Follow-ups</p>
              <p className="text-xs text-muted">Review scans and update recovery checks</p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>
      </Card>

      {/* Role-Gated Workspaces */}
      {(canAccessOrg || canAccessAdmin) && (
        <Card className="divide-y divide-border p-0 overflow-hidden">
          {canAccessOrg && (
            <button
              type="button"
              onClick={() => navigate('/org')}
              className="w-full p-4 min-h-[56px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-primary text-white flex items-center justify-center shrink-0">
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
          )}

          {canAccessAdmin && (
            <button
              type="button"
              onClick={() => navigate('/admin')}
              className="w-full p-4 min-h-[56px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-dark-card border border-border text-white flex items-center justify-center shrink-0">
                  <ShieldCheck size={18} />
                </div>
                <div>
                  <p className="text-sm font-bold text-text-primary">ChaiQ Administration Console</p>
                  <p className="text-xs text-muted">
                    Organisations, roles & permissions, monitoring, and audit logs
                  </p>
                </div>
              </div>
              <ChevronRight size={18} className="text-muted shrink-0" />
            </button>
          )}
        </Card>
      )}

      {/* Appearance Theme */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-surface-muted text-text-primary flex items-center justify-center shrink-0">
            <Sun size={18} />
          </div>
          <div>
            <p className="text-sm font-bold text-text-primary">Appearance</p>
            <p className="text-xs text-muted">Switch between bright field view and low-glare dark mode</p>
          </div>
        </div>
        <div className="flex items-center gap-1 bg-background p-1 rounded-xl border border-border">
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
                  'min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                  active
                    ? 'bg-surface text-text-primary shadow-xs border border-border/60'
                    : 'text-muted hover:text-text-primary'
                )}
              >
                <Icon size={13} />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Voice Guidance Language */}
      <Card className="p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-surface-muted text-text-primary flex items-center justify-center shrink-0">
            <Languages size={18} />
          </div>
          <div>
            <p className="text-sm font-bold text-text-primary">Voice Guidance Language</p>
            <p className="text-xs text-muted">Used when listening to treatment instructions</p>
          </div>
        </div>
        <select
          aria-label="Voice Guidance Language"
          disabled={savingLang}
          value={profile.preferredLanguage || 'English'}
          onChange={(e) => handleLanguageChange(e.target.value as SupportedLanguage)}
          className="min-h-[42px] bg-background border border-border rounded-xl px-3 text-xs font-semibold text-text-primary"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l.code} value={l.name}>
              {l.name}
            </option>
          ))}
        </select>
      </Card>

      {/* Offline Sync & Queue Manager */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={cn(
                'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                isOnline
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
              )}
            >
              {isOnline ? <Wifi size={18} /> : <WifiOff size={18} />}
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">Offline Sync & Queue</p>
              <p className="text-xs text-muted">
                {isOnline ? 'Connected' : 'Offline mode'} ·{' '}
                <span className="tabular-nums">{pendingOfflineCount}</span> pending field scan(s)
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
        <Button variant="danger" fullWidth onClick={signOut}>
          <LogOut size={16} />
          <span>Sign Out</span>
        </Button>
      </div>
    </div>
  );
}

// --- Responsive App Shell ---

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, setProfile, loading, profileLoading, error, isOnline, syncOfflineQueue } =
    useAuth();
  const { farms, plotsByFarm, observations, followUps, alerts, organisations } = useFarmData();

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

  if (!user && !profile) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6 text-center">
        <Card className="p-6 max-w-sm space-y-3">
          <p className="text-sm font-bold text-text-primary">ChaiQ Could Not Start</p>
          <p className="text-xs text-muted">{error || 'ChaiQ could not initialize. Please reload and try again.'}</p>
          <Button size="sm" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </Card>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6 text-center">
        <Card className="p-6 max-w-sm space-y-3">
          <p className="text-sm font-bold text-text-primary">Initializing Account</p>
          <p className="text-xs text-muted">Waiting for your profile record to sync.</p>
          <Button size="sm" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </Card>
      </div>
    );
  }

  const canAccessOrg =
    profile.role === 'field_officer' ||
    profile.role === 'org_admin' ||
    profile.role === 'super_admin';
  const canAccessAdmin = profile.role === 'super_admin';

  const activeWorkspace = location.pathname.startsWith('/admin')
    ? 'admin'
    : location.pathname.startsWith('/org')
    ? 'org'
    : 'farmer';

  const mobileRouteTitle = (() => {
    if (location.pathname.startsWith('/analytics')) return 'Crop Health';
    if (location.pathname.startsWith('/farms')) return 'My Farms & Plots';
    if (location.pathname.startsWith('/marketplace')) return 'Tea Marketplace';
    if (location.pathname.startsWith('/alerts')) return 'Alerts & Advisories';
    if (location.pathname.startsWith('/settings')) return 'Settings';
    if (location.pathname.startsWith('/org')) return 'Organisation';
    if (location.pathname.startsWith('/admin')) return 'Administration';
    return 'ChaiQ';
  })();

  const isHomeRoute = location.pathname === '/';

  const openScanner = (obs: CropObservation | null = null, farmId: string | null = null) => {
    setSelectedObservation(obs);
    setScanFarmId(farmId);
    setScanOpen(true);
  };

  const openSoilReadings = () => {
    if (farms.length > 0) setAutoOpenSoil(true);
    navigate('/farms');
  };

  const completeOnboarding = () => {
    localStorage.setItem('chaiq_onboarding_done', 'true');
    setShowOnboarding(false);
  };

  return (
    <div className="min-h-screen bg-background text-text-primary font-sans">
      {showOnboarding && <Onboarding onComplete={completeOnboarding} />}

      {/* Mobile Compact Sticky App Bar (48px + 64px bottom bar = 112px <= 15% viewport) */}
      <header className="md:hidden sticky top-0 z-30 h-12 bg-surface/90 backdrop-blur-md border-b border-border px-3 flex items-center justify-between gap-2 no-print">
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
            className="min-h-[40px] min-w-[40px] -ml-1 rounded-xl flex items-center justify-center text-text-primary hover:bg-surface-muted active:scale-95 transition-transform cursor-pointer"
          >
            <ChevronLeft size={20} />
          </button>
        )}

        {!isHomeRoute && (
          <span className="text-sm font-bold text-text-primary truncate">{mobileRouteTitle}</span>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          {!isOnline && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[10px] font-bold">
              <WifiOff size={11} />
              <span>Offline</span>
            </span>
          )}
          <ThemeToggleButton className="w-9 h-9" />
          <button
            type="button"
            onClick={() => navigate('/alerts')}
            aria-label="Open Alerts"
            className="relative w-9 h-9 rounded-xl bg-surface border border-border text-text-secondary hover:text-text-primary flex items-center justify-center cursor-pointer"
          >
            <Bell size={16} />
            {alerts.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-danger" />
            )}
          </button>
        </div>
      </header>

      {/* Desktop Top Navigation Bar */}
      <header className="hidden md:block sticky top-0 z-30 bg-surface border-b border-border no-print">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="cursor-pointer text-left"
            >
              <Logo size="sm" showText />
            </button>

            {/* Primary Workspace Switcher */}
            {(canAccessOrg || canAccessAdmin) && (
              <div className="flex items-center gap-1 bg-background p-1 rounded-xl border border-border">
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors',
                    activeWorkspace === 'farmer'
                      ? 'bg-surface text-text-primary shadow-xs'
                      : 'text-muted hover:text-text-primary'
                  )}
                >
                  Farmer
                </button>
                {canAccessOrg && (
                  <button
                    type="button"
                    onClick={() => navigate('/org')}
                    className={cn(
                      'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors',
                      activeWorkspace === 'org'
                        ? 'bg-surface text-text-primary shadow-xs'
                        : 'text-muted hover:text-text-primary'
                    )}
                  >
                    Organisation
                  </button>
                )}
                {canAccessAdmin && (
                  <button
                    type="button"
                    onClick={() => navigate('/admin')}
                    className={cn(
                      'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors',
                      activeWorkspace === 'admin'
                        ? 'bg-surface text-text-primary shadow-xs'
                        : 'text-muted hover:text-text-primary'
                    )}
                  >
                    Admin
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Farmer Route Links on Desktop */}
          {activeWorkspace === 'farmer' && (
            <nav className="flex items-center gap-1">
              {[
                { label: 'Home', path: '/' },
                { label: 'Analytics', path: '/analytics' },
                { label: 'Farms', path: '/farms' },
                { label: 'Marketplace', path: '/marketplace' },
                { label: 'Alerts', path: '/alerts' },
                { label: 'Settings', path: '/settings' },
              ].map((item) => {
                const active = location.pathname === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => navigate(item.path)}
                    className={cn(
                      'px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors',
                      active
                        ? 'bg-accent text-primary'
                        : 'text-text-secondary hover:bg-surface-muted'
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="flex items-center gap-2.5 shrink-0">
            {!isOnline && (
              <Badge variant="warning">
                <WifiOff size={12} />
                <span>Offline</span>
              </Badge>
            )}
            <ThemeToggleButton />
            <Button size="sm" onClick={() => openScanner(null)}>
              <Camera size={15} />
              <span>New Scan</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        className={cn(
          'mx-auto px-4 sm:px-6 py-4 sm:py-7',
          activeWorkspace === 'farmer' ? 'max-w-3xl lg:max-w-5xl' : 'max-w-7xl'
        )}
      >
        {/* Non-sticky Mobile Workspace Switcher for Org/Admin roles */}
        {(canAccessOrg || canAccessAdmin) && (
          <div className="md:hidden mb-4 bg-surface border border-border rounded-2xl px-3.5 py-2 flex items-center justify-between gap-2 no-print">
            <span className="text-xs font-bold text-text-secondary">Workspace</span>
            <div className="flex items-center gap-1 bg-background p-1 rounded-xl border border-border">
              <button
                type="button"
                onClick={() => navigate('/')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer',
                  activeWorkspace === 'farmer' ? 'bg-surface text-text-primary shadow-xs' : 'text-muted'
                )}
              >
                Farmer
              </button>
              {canAccessOrg && (
                <button
                  type="button"
                  onClick={() => navigate('/org')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer',
                    activeWorkspace === 'org' ? 'bg-surface text-text-primary shadow-xs' : 'text-muted'
                  )}
                >
                  Org
                </button>
              )}
              {canAccessAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer',
                    activeWorkspace === 'admin' ? 'bg-surface text-text-primary shadow-xs' : 'text-muted'
                  )}
                >
                  Admin
                </button>
              )}
            </div>
          </div>
        )}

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
                onProfileUpdated={(updated) => setProfile(updated)}
                onScanFarm={(farmId) => openScanner(null, farmId)}
                autoOpenSoil={autoOpenSoil}
                onSoilOpened={() => setAutoOpenSoil(false)}
              />
            }
          />
          <Route
            path="/marketplace"
            element={<Marketplace defaultDistrict={profile.district || 'Kabarole'} />}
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
          <Route
            path="/admin"
            element={
              canAccessAdmin ? (
                <AdminConsole profile={profile} organisations={organisations} />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {/* Mobile 5-Tab Bottom Navigation matching Reference UI */}
      <nav
        aria-label="Primary Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-surface/95 backdrop-blur-md border-t border-border h-16 px-2 flex items-center justify-around no-print"
      >
        {[
          { label: 'Home', path: '/', icon: HomeIcon },
          { label: 'Analytics', path: '/analytics', icon: BarChart2 },
        ].map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] py-1 active:scale-95 transition-transform cursor-pointer',
                active ? 'text-primary' : 'text-muted'
              )}
            >
              <Icon size={20} strokeWidth={active ? 2.4 : 1.9} />
              <span className="text-[11px] font-semibold">{item.label}</span>
            </button>
          );
        })}

        {/* Center Elevated Green Scan Button */}
        <div className="relative -mt-6 flex flex-col items-center">
          <button
            type="button"
            aria-label="Open ChaiQ Scan"
            onClick={() => openScanner(null)}
            className="w-14 h-14 rounded-full bg-primary text-white border-4 border-background shadow-md flex items-center justify-center hover:bg-primary-dark active:scale-95 transition-transform cursor-pointer"
          >
            <ScanLine size={23} />
          </button>
          <span className="text-[11px] font-semibold text-text-secondary mt-0.5">Scan</span>
        </div>

        {[
          { label: 'Alerts', path: '/alerts', icon: Bell },
          { label: 'Settings', path: '/settings', icon: SettingsIcon },
        ].map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] py-1 active:scale-95 transition-transform cursor-pointer relative',
                active ? 'text-primary' : 'text-muted'
              )}
            >
              <Icon size={20} strokeWidth={active ? 2.4 : 1.9} />
              {item.path === '/alerts' && alerts.length > 0 && (
                <span className="absolute top-1.5 right-3.5 w-2 h-2 rounded-full bg-danger" />
              )}
              <span className="text-[11px] font-semibold">{item.label}</span>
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
