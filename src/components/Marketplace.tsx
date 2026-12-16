import React, { useState, useEffect } from 'react';
import {
  db,
  auth,
  googleProvider,
  signInWithPopup,
  signInWithRedirect,
  onAuthStateChanged,
  User,
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  serverTimestamp,
  deleteField,
  where,
  handleFirestoreError,
  formatFriendlyFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  ShoppingBag,
  Plus,
  Search,
  CheckCircle2,
  X,
  AlertCircle,
  MapPin,
  Phone,
  Trash2,
  Copy,
  Check,
  Pencil,
  LogIn,
  ImagePlus,
  ExternalLink,
} from 'lucide-react';
import { cn } from '../lib/utils';
import Button from './Button';
import Card from './Card';
import Badge from './Badge';
import Chip from './Chip';
import Skeleton from './Skeleton';
import { z } from 'zod';
import { UGANDA_TEA_DISTRICTS } from '../lib/ugandaData';
import { inferMarketplaceImage } from '../lib/marketplaceImages';
import {
  uploadMarketplaceListingPhoto,
  deleteBucketObject,
} from '../lib/storageBucket';

const listingSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(100, 'Title is too long'),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(1000, 'Description is too long'),
  price: z.number().min(0, 'Price cannot be negative').max(1_000_000_000, 'Price is too high'),
  currency: z.enum(['UGX', 'USD', 'KSh']),
  district: z.string().trim().min(2, 'Select a district').max(80),
  category: z.enum(['Leaves', 'Equipment', 'Services', 'Inputs', 'Other']),
});

type Category = 'All' | 'Leaves' | 'Equipment' | 'Services' | 'Inputs' | 'Other';

interface ExternalListing {
  id: string;
  title: string;
  description: string;
  price: number;
  priceLabel?: string;
  currency: string;
  category: string;
  seller: string;
  foundInLiveCatalogue?: boolean;
  district: string;
  sourceUrl: string;
  sourceName?: string;
  sourceDomain?: string;
  sourceReachable?: boolean;
  priceNote?: string;
  unit?: string;
  imageUrl?: string | null;
  liveImageUrl?: string | null;
  imageKey?: string;
  checkedAt?: string;
  isLiveWeb?: boolean;
}

interface Listing {
  id: string;
  uid: string;
  authorName: string;
  district?: string;
  title: string;
  description: string;
  price: number;
  currency?: string;
  category: string;
  status: 'Available' | 'Sold';
  imageUrl?: string;
  storagePath?: string;
  createdAt: any;
}

function getSafeExternalImageSrc(rawUrl?: string | null): string | null {
  if (!rawUrl || !rawUrl.startsWith('https://')) return null;
  return rawUrl;
}

const Marketplace: React.FC<{ defaultDistrict?: string }> = ({
  defaultDistrict = 'Kampala',
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => auth.currentUser);
  const [listings, setListings] = useState<Listing[]>([]);
  const [externalListings, setExternalListings] = useState<ExternalListing[]>([]);
  const [externalLoading, setExternalLoading] = useState(true);
  const [externalCheckedAt, setExternalCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Category>('All');
  const [districtFilter, setDistrictFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingListing, setEditingListing] = useState<Listing | null>(null);
  const [selectedListing, setSelectedListing] = useState<Listing | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoUploadFailed, setPhotoUploadFailed] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    price: '',
    currency: 'UGX' as 'UGX' | 'USD' | 'KSh',
    district: defaultDistrict || 'Kampala',
    category: 'Leaves' as Exclude<Category, 'All'>,
  });

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setCurrentUser(u);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const loadExternalListings = async () => {
      try {
        const response = await fetch('/api/marketplace', { headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`Marketplace feed returned ${response.status}`);
        const payload = await response.json();
        if (!Array.isArray(payload.items)) throw new Error('Marketplace feed format is invalid');
        if (active) {
          setExternalListings(payload.items);
          setExternalCheckedAt(payload.checkedAt || new Date().toISOString());
        }
      } catch (err) {
        console.error('External supplier marketplace feed failed:', err);
      } finally {
        if (active) setExternalLoading(false);
      }
    };
    loadExternalListings();
    const refreshId = window.setInterval(loadExternalListings, 15 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(refreshId);
    };
  }, []);

  useEffect(() => {
    if (!currentUser || currentUser.isAnonymous) {
      setListings([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const listingsRef = collection(db, 'listings');
    const q =
      filter === 'All'
        ? query(listingsRef, orderBy('createdAt', 'desc'))
        : query(listingsRef, where('category', '==', filter));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const nowFallback = Date.now();
        const data = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Listing[];
        data.sort((a, b) => {
          const aMs = typeof a.createdAt?.toMillis === 'function' ? a.createdAt.toMillis() : nowFallback;
          const bMs = typeof b.createdAt?.toMillis === 'function' ? b.createdAt.toMillis() : nowFallback;
          return bMs - aMs;
        });
        setListings(data);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'listings');
      }
    );

    return () => unsubscribe();
  }, [filter, currentUser?.uid, currentUser?.isAnonymous]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  const handleGoogleSignIn = async () => {
    if (signingIn) return;
    setSigningIn(true);
    setBannerError(null);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setSuccessMsg('Signed in with Google. Community listings and photo buckets enabled.');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      if (err?.code === 'auth/cancelled-popup-request') {
        return;
      }
      if (err?.code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: any) {
          setBannerError(redirectErr?.message || 'Unable to start Google sign-in.');
        }
      } else if (err?.code !== 'auth/popup-closed-by-user') {
        const msg =
          err?.code === 'auth/unauthorized-domain'
            ? `Domain ${window.location.hostname} must be added to Firebase Console → Authentication → Settings → Authorized domains.`
            : err?.code === 'auth/operation-not-allowed'
            ? 'Google Sign-In is disabled in Firebase Console. Enable Google under Authentication → Sign-in method.'
            : err?.code === 'auth/network-request-failed'
            ? 'Network error while signing in with Google. Check your connection and retry.'
            : err?.message || 'Unable to sign in with Google.';
        setBannerError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const filteredListings = listings.filter((l) => {
    const matchesDistrict = districtFilter === 'All' || (l.district || '') === districtFilter;
    const matchesSearch =
      (l.title || '').toLowerCase().includes(search.toLowerCase()) ||
      (l.description || '').toLowerCase().includes(search.toLowerCase()) ||
      (l.district || '').toLowerCase().includes(search.toLowerCase());
    return matchesDistrict && matchesSearch;
  });

  const filteredExternalListings = externalListings.filter((item) => {
    const matchesCategory = filter === 'All' || item.category === filter;
    const matchesDistrict =
      districtFilter === 'All' ||
      (item.district || '').toLowerCase() === 'uganda' ||
      (item.district || '').toLowerCase() === districtFilter.toLowerCase();
    const haystack = `${item.title} ${item.description} ${item.seller} ${item.sourceName || ''}`.toLowerCase();
    return matchesCategory && matchesDistrict && haystack.includes(search.toLowerCase());
  });

  const openCreateModal = () => {
    setEditingListing(null);
    setError(null);
    setPhotoUploadFailed(false);
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setPhotoRemoved(false);
    setFormData({
      title: '',
      description: '',
      price: '',
      currency: 'UGX',
      district: defaultDistrict || 'Kampala',
      category: filter !== 'All' ? filter : 'Leaves',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (listing: Listing) => {
    setEditingListing(listing);
    setError(null);
    setPhotoUploadFailed(false);
    setPhotoFile(null);
    setPhotoPreviewUrl(listing.imageUrl || null);
    setPhotoRemoved(false);
    setFormData({
      title: listing.title,
      description: listing.description,
      price: String(listing.price),
      currency: (listing.currency as 'UGX' | 'USD' | 'KSh') || 'UGX',
      district: listing.district || defaultDistrict || 'Kampala',
      category: (listing.category as Exclude<Category, 'All'>) || 'Leaves',
    });
    setIsModalOpen(true);
  };

  const handleListingPhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoUploadFailed(false);
    setError(null);
    setPhotoFile(file);
    setPhotoRemoved(false);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    e.target.value = '';
  };

  const handleRemovePhoto = () => {
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setPhotoRemoved(true);
    setPhotoUploadFailed(false);
    setError(null);
  };

  const publishListing = async (skipPhotoUpload = false) => {
    if (!currentUser || currentUser.isAnonymous) {
      setError('Sign in with Google first to publish listings.');
      return;
    }

    const numericPrice = formData.price.trim() === '' ? NaN : Number(formData.price);
    if (!Number.isFinite(numericPrice)) {
      setError('Enter a valid price (use 0 if negotiable).');
      return;
    }

    try {
      setIsSubmitting(true);
      setError(null);
      setPhotoUploadFailed(false);
      setBannerError(null);

      const validated = listingSchema.parse({
        ...formData,
        price: numericPrice,
      });

      let uploadedImageUrl = photoRemoved ? undefined : editingListing?.imageUrl;
      let uploadedStoragePath = photoRemoved ? undefined : editingListing?.storagePath;

      if (photoFile && !skipPhotoUpload) {
        try {
          const itemKey = editingListing?.id || `item_${Date.now()}`;
          const uploadResult = await uploadMarketplaceListingPhoto(currentUser.uid, itemKey, photoFile);
          uploadedImageUrl = uploadResult.imageUrl;
          uploadedStoragePath = uploadResult.storagePath;
        } catch (uploadErr: any) {
          console.warn('Listing photo bucket upload failed:', uploadErr);
          const detail = uploadErr?.message ? ` (${uploadErr.message})` : '';
          setPhotoUploadFailed(true);
          setError(`Photo upload failed${detail}. Retry or publish without the photo.`);
          setIsSubmitting(false);
          return;
        }
      }

      const extraFields: Record<string, any> = {};
      if (uploadedImageUrl) {
        extraFields.imageUrl = uploadedImageUrl.slice(0, 1000);
      } else if (editingListing?.imageUrl && photoRemoved) {
        extraFields.imageUrl = deleteField();
      }
      if (uploadedStoragePath) {
        extraFields.storagePath = uploadedStoragePath.slice(0, 300);
      } else if (editingListing?.storagePath && photoRemoved) {
        extraFields.storagePath = deleteField();
      }

      if (editingListing) {
        const listingPath = `listings/${editingListing.id}`;
        try {
          await updateDoc(doc(db, 'listings', editingListing.id), {
            ...validated,
            district: validated.district || 'Kampala',
            ...extraFields,
          });
        } catch (writeErr) {
          handleFirestoreError(writeErr, OperationType.UPDATE, listingPath);
        }
        if (photoRemoved && editingListing.storagePath && !uploadedStoragePath) {
          await deleteBucketObject(editingListing.storagePath);
        }
        setSuccessMsg('Marketplace listing updated.');
      } else {
        const safeAuthorName =
          (currentUser.displayName || 'Farmer').trim().slice(0, 100) || 'Farmer';
        try {
          await addDoc(collection(db, 'listings'), {
            uid: currentUser.uid,
            authorName: safeAuthorName,
            ...validated,
            district: validated.district || 'Kampala',
            ...extraFields,
            status: 'Available',
            createdAt: serverTimestamp(),
          });
        } catch (createErr) {
          handleFirestoreError(createErr, OperationType.CREATE, 'listings');
        }
        if (filter !== 'All' && filter !== validated.category) {
          setFilter('All');
        }
        if (districtFilter !== 'All' && districtFilter !== validated.district) {
          setDistrictFilter('All');
        }
        if (search) setSearch('');
        setSuccessMsg('Listing published to Community Farmer Listings.');
      }

      setIsModalOpen(false);
      setEditingListing(null);
      setPhotoFile(null);
      setPhotoPreviewUrl(null);
      setPhotoRemoved(false);
      setPhotoUploadFailed(false);
      setFormData({
        title: '',
        description: '',
        price: '',
        currency: 'UGX',
        district: defaultDistrict || 'Kampala',
        category: 'Leaves',
      });
      window.setTimeout(() => {
        document.getElementById('community-listings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 150);
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err) {
      if (err instanceof z.ZodError) {
        setError(err.issues[0].message);
      } else {
        setError(formatFriendlyFirestoreError(err, 'Unable to save listing. Please try again.'));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await publishListing(false);
  };

  const toggleStatus = async (listing: Listing) => {
    if (listing.uid !== currentUser?.uid) return;
    const newStatus = listing.status === 'Available' ? 'Sold' : 'Available';
    setBannerError(null);
    try {
      const listingPath = `listings/${listing.id}`;
      try {
        await updateDoc(doc(db, 'listings', listing.id), { status: newStatus });
      } catch (updateErr) {
        handleFirestoreError(updateErr, OperationType.UPDATE, listingPath);
      }
      setSuccessMsg(`Listing marked as ${newStatus}.`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setBannerError(
        formatFriendlyFirestoreError(err, 'Unable to update listing status right now.')
      );
    }
  };

  const handleDeleteListing = async (listing: Listing) => {
    if (listing.uid !== currentUser?.uid) return;
    setBannerError(null);
    try {
      const listingPath = `listings/${listing.id}`;
      try {
        await deleteDoc(doc(db, 'listings', listing.id));
      } catch (delErr) {
        handleFirestoreError(delErr, OperationType.DELETE, listingPath);
      }
      if (listing.storagePath) {
        await deleteBucketObject(listing.storagePath);
      }
      setConfirmDeleteId(null);
      setSuccessMsg('Listing removed from the marketplace.');
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setBannerError(formatFriendlyFirestoreError(err, 'Unable to delete listing right now.'));
    }
  };

  const handleCopyInquiry = async (listing: Listing) => {
    const summary = `${listing.title || 'Listing'} — ${listing.currency || 'UGX'} ${Number(listing.price ?? 0).toLocaleString()} (${listing.district || 'Uganda'}), Seller: ${listing.authorName || 'Farmer'}`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedId(listing.id);
      setTimeout(() => setCopiedId(null), 2500);
    } catch {
      setBannerError('Copy not supported in this browser.');
    }
  };

  return (
    <div className="space-y-6 pb-28 md:pb-10 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted">Tea Trade &amp; Farm Inputs</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">Marketplace</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={openCreateModal}>
            <Plus size={18} />
            <span>Post Listing</span>
          </Button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-sm font-medium flex items-center gap-2">
          <CheckCircle2 size={18} className="shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {bannerError && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200 text-sm font-medium flex items-center gap-2">
          <AlertCircle size={18} className="shrink-0" />
          <span>{bannerError}</span>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={18} />
            <input
              type="text"
              placeholder="Search green leaf, sprayers, fertilizer, or district..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full min-h-[46px] bg-surface border border-transparent focus:border-primary/40 rounded-2xl py-2.5 pl-11 pr-4 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/20 transition-colors"
            />
          </div>
          <select
            aria-label="Filter by Uganda district"
            value={districtFilter}
            onChange={(e) => setDistrictFilter(e.target.value)}
            className="min-h-[46px] bg-surface border border-transparent focus:border-primary/40 rounded-2xl px-4 text-sm font-medium text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          >
            <option value="All">All Districts</option>
            {UGANDA_TEA_DISTRICTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          {(['All', 'Leaves', 'Inputs', 'Equipment', 'Services', 'Other'] as Category[]).map((cat) => (
            <Chip key={cat} active={filter === cat} onClick={() => setFilter(cat)}>
              {cat}
            </Chip>
          ))}
        </div>
      </div>

      {/* Live Supplier Catalogues Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-text-primary">Uganda farm supplies</h2>
              <Badge variant="success">Verified suppliers</Badge>
            </div>
            <p className="text-xs text-muted mt-1">
              Live supplier catalogue items &amp; product photos for Ugandan tea farming · UGX
            </p>
          </div>
          <p className="text-[11px] text-muted">
            {externalLoading
              ? 'Loading supplier photos & prices…'
              : `${filteredExternalListings.length} items · checked ${
                  externalCheckedAt
                    ? new Date(externalCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : 'recently'
                }`}
          </p>
        </div>

        {filteredExternalListings.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredExternalListings.map((item) => {
              const fallbackImg = inferMarketplaceImage(item.title, item.category, item.imageKey);
              const safeUrl = getSafeExternalImageSrc(item.imageUrl);
              const primaryImg = safeUrl || fallbackImg;
              return (
                <Card key={item.id} className="overflow-hidden flex flex-col justify-between gap-3 p-0">
                  <a
                    href={item.sourceUrl || '#'}
                    target={item.sourceUrl ? '_blank' : undefined}
                    rel={item.sourceUrl ? 'noopener noreferrer' : undefined}
                    className="block h-44 bg-surface-muted overflow-hidden relative"
                    aria-label={`View ${item.title} at supplier`}
                  >
                    <img
                      src={primaryImg}
                      alt={item.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (safeUrl && img.dataset.proxyTried !== '1') {
                          img.dataset.proxyTried = '1';
                          img.src = `/api/marketplace/image?url=${encodeURIComponent(safeUrl)}`;
                          return;
                        }
                        if (img.src !== fallbackImg) {
                          img.src = fallbackImg;
                        }
                      }}
                      className="w-full h-full object-cover"
                    />
                  </a>
                  <div className="space-y-2 px-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-primary">
                        {item.category} · {item.district}
                      </span>
                      <Badge variant={item.isLiveWeb ? 'info' : 'success'}>
                        {item.isLiveWeb ? 'Live web' : 'Supplier'}
                      </Badge>
                    </div>
                    <h3 className="text-base font-bold text-text-primary">{item.title}</h3>
                    <p className="text-sm text-text-secondary leading-relaxed">{item.description}</p>
                    <p className="text-lg font-bold text-text-primary tabular-nums">
                      {item.priceLabel || `${item.currency} ${Number(item.price).toLocaleString()}`}
                    </p>
                    {item.priceNote && <p className="text-[11px] text-muted">{item.priceNote}</p>}
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-border pt-3 px-5 pb-5">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-text-primary truncate">{item.seller}</p>
                      <p className="text-[11px] text-muted truncate">
                        {item.sourceReachable && item.foundInLiveCatalogue
                          ? 'Found in live supplier catalogue'
                          : item.sourceReachable
                          ? 'Supplier page reachable'
                          : 'Confirm stock with supplier'}
                      </p>
                    </div>
                    {item.sourceUrl && (
                      <a
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 inline-flex items-center justify-center gap-1 rounded-full px-4 py-2 min-h-[38px] bg-[#111312] text-lime dark:bg-lime dark:text-[#111312] text-xs font-bold hover:opacity-90 transition-opacity"
                      >
                        <span>View supplier</span>
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        ) : externalLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Skeleton className="h-64 rounded-2xl" />
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        ) : (
          <p className="text-xs text-muted">No supplier items match this filter. Try All or clear search.</p>
        )}
        <p className="text-[11px] text-muted">
          Third-party supplier listings are pulled from Ugandan agricultural catalogues. Confirm stock, pricing, and delivery directly before paying.
        </p>
      </section>

      {/* Community Farmer & Estate Trade Section */}
      <section id="community-listings" className="space-y-3 pt-2 scroll-mt-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-text-primary">Community Farmer Listings</h2>
            <p className="text-xs text-muted">Direct farmer-to-farmer trade with Cloud Bucket photos</p>
          </div>
          {currentUser && !currentUser.isAnonymous && (
            <Button variant="outline" size="sm" onClick={openCreateModal}>
              <Plus size={15} />
              <span>Post Listing</span>
            </Button>
          )}
        </div>

        {!currentUser || currentUser.isAnonymous ? (
          <Card className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-text-primary">Sign in with Google for Community Trade</p>
              <p className="text-xs text-muted">
                Browse peer listings, upload item photos to Firebase Storage buckets, and publish green leaf or farm equipment offers.
              </p>
            </div>
            <Button variant="lime" size="sm" onClick={handleGoogleSignIn} disabled={signingIn} className="shrink-0">
              <LogIn size={15} />
              <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
            </Button>
          </Card>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Skeleton className="h-44 rounded-2xl" />
            <Skeleton className="h-44 rounded-2xl" />
          </div>
        ) : filteredListings.length === 0 ? (
          <Card className="py-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-surface-muted text-muted flex items-center justify-center mx-auto">
              <ShoppingBag size={24} />
            </div>
            <div className="space-y-1">
              <p className="text-base font-bold text-text-primary">No community listings yet</p>
              <p className="text-xs text-muted">
                Try clearing your filter or publish the first farmer listing in this category.
              </p>
            </div>
            <div>
              <Button variant="outline" size="sm" onClick={openCreateModal}>
                Create Listing
              </Button>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredListings.map((listing) => {
              const isOwner = listing.uid === currentUser?.uid;
              return (
                <Card
                  key={listing.id}
                  className={cn(
                    'flex flex-col justify-between gap-4 overflow-hidden',
                    listing.imageUrl ? 'p-0' : 'p-5',
                    listing.status === 'Sold' && 'opacity-75 bg-surface-muted/70'
                  )}
                >
                  {listing.imageUrl && (
                    <div className="h-40 bg-surface-muted overflow-hidden">
                      <img
                        src={listing.imageUrl}
                        alt={listing.title}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const fb = inferMarketplaceImage(listing.title, listing.category);
                          if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                        }}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className={cn('space-y-3', listing.imageUrl && 'px-5')}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 text-xs text-muted">
                          <span className="font-medium text-primary">{listing.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={12} />
                            {listing.district || 'Uganda'}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-text-primary truncate">{listing.title}</h3>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <p className="text-base font-bold text-text-primary tabular-nums">
                          {listing.currency || 'UGX'} {Number(listing.price ?? 0).toLocaleString()}
                        </p>
                        <Badge variant={listing.status === 'Sold' ? 'neutral' : 'success'}>
                          {listing.status || 'Available'}
                        </Badge>
                      </div>
                    </div>

                    <p className="text-sm text-text-secondary line-clamp-2 leading-relaxed">
                      {listing.description || ''}
                    </p>
                  </div>

                  <div
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border',
                      listing.imageUrl && 'px-5 pb-5'
                    )}
                  >
                    <div className="text-xs min-w-0">
                      <p className="font-semibold text-text-primary truncate">{listing.authorName || 'Farmer'}</p>
                      <p className="text-muted">Registered Seller</p>
                    </div>

                    {isOwner ? (
                      <div className="flex items-center gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => toggleStatus(listing)}>
                          {listing.status === 'Available' ? 'Mark Sold' : 'Relist'}
                        </Button>
                        <button
                          type="button"
                          aria-label="Edit listing"
                          onClick={() => openEditModal(listing)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-background text-muted hover:text-text-primary hover:bg-surface-muted transition-colors cursor-pointer"
                        >
                          <Pencil size={15} />
                        </button>
                        {confirmDeleteId === listing.id ? (
                          <div className="flex items-center gap-1">
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => handleDeleteListing(listing)}
                            >
                              Confirm
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label="Delete listing"
                            onClick={() => setConfirmDeleteId(listing.id)}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-background text-muted hover:text-danger transition-colors cursor-pointer"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setSelectedListing(listing)}
                      >
                        <Phone size={14} />
                        <span>Contact</span>
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Seller Contact Modal */}
      {selectedListing && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">Seller Details</h3>
              <button
                type="button"
                onClick={() => setSelectedListing(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            {selectedListing.imageUrl && (
              <img
                src={selectedListing.imageUrl}
                alt={selectedListing.title}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const fb = inferMarketplaceImage(selectedListing.title, selectedListing.category);
                  if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                }}
                className="w-full h-40 object-cover rounded-xl"
              />
            )}
            <div className="space-y-2 text-sm">
              <p className="font-semibold text-text-primary">{selectedListing.title}</p>
              <p className="text-text-secondary leading-relaxed">{selectedListing.description}</p>
              <div className="pt-3 border-t border-border text-xs text-muted space-y-1.5">
                <p>Seller: <span className="font-semibold text-text-primary">{selectedListing.authorName || 'Farmer'}</span></p>
                <p>District: <span className="font-semibold text-text-primary">{selectedListing.district || 'Uganda'}</span></p>
                <p>Price: <span className="font-semibold text-primary tabular-nums">{selectedListing.currency || 'UGX'} {Number(selectedListing.price ?? 0).toLocaleString()}</span></p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="outline" onClick={() => handleCopyInquiry(selectedListing)}>
                {copiedId === selectedListing.id ? <Check size={15} /> : <Copy size={15} />}
                <span>{copiedId === selectedListing.id ? 'Copied' : 'Copy Details'}</span>
              </Button>
              <Button onClick={() => setSelectedListing(null)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Listing Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-text-primary">
                  {editingListing ? 'Edit Marketplace Listing' : 'New Marketplace Listing'}
                </h2>
                <p className="text-xs text-muted">List tea leaves, inputs, or equipment</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsModalOpen(false);
                  setEditingListing(null);
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {(!currentUser || currentUser.isAnonymous) && (
              <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/30 space-y-2.5">
                <p className="text-xs font-semibold text-text-primary">
                  Sign in with Google to publish items and upload photos to Cloud Storage.
                </p>
                <Button size="sm" variant="lime" onClick={handleGoogleSignIn} disabled={signingIn}>
                  <LogIn size={14} />
                  <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
                </Button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-secondary">Item Photo (Optional · Saved to Bucket)</label>
                <div className="flex items-center gap-3">
                  {photoPreviewUrl && (
                    <img
                      src={photoPreviewUrl}
                      alt="Item preview"
                      className="w-16 h-16 rounded-xl object-cover border border-border shrink-0"
                    />
                  )}
                  <label className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-dashed border-border bg-background hover:bg-surface-muted text-xs font-semibold text-text-primary flex items-center justify-center gap-2 cursor-pointer transition-colors">
                    <ImagePlus size={16} />
                    <span>{photoPreviewUrl ? 'Replace Photo' : 'Upload Item Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleListingPhotoChange}
                    />
                  </label>
                  {photoPreviewUrl && (
                    <button
                      type="button"
                      onClick={handleRemovePhoto}
                      aria-label="Remove photo"
                      className="min-h-[44px] px-3 rounded-xl border border-border bg-background hover:bg-surface-muted text-xs font-semibold text-danger cursor-pointer shrink-0"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-secondary">Title</label>
                <input
                  required
                  minLength={3}
                  maxLength={100}
                  type="text"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder="e.g. Fresh Green Tea Leaf — 250 kg"
                  className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 py-2 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Price</label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="any"
                    value={formData.price}
                    onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                    placeholder="50000"
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 py-2 text-sm text-text-primary placeholder:text-muted tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Currency</label>
                  <select
                    value={formData.currency}
                    onChange={(e) => setFormData({ ...formData, currency: e.target.value as any })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="UGX">UGX</option>
                    <option value="USD">USD</option>
                    <option value="KSh">KSh</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Category</label>
                  <select
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value as any })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="Leaves">Leaves</option>
                    <option value="Inputs">Inputs</option>
                    <option value="Equipment">Equipment</option>
                    <option value="Services">Services</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">District</label>
                  <select
                    value={formData.district}
                    onChange={(e) => setFormData({ ...formData, district: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {formData.district && !UGANDA_TEA_DISTRICTS.includes(formData.district as any) && (
                      <option value={formData.district}>{formData.district}</option>
                    )}
                    {UGANDA_TEA_DISTRICTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-secondary">Description</label>
                <textarea
                  required
                  minLength={10}
                  maxLength={1000}
                  rows={3}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Describe quality, quantity, pickup point, and availability (min 10 characters)..."
                  className="w-full bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 space-y-2 text-rose-700 dark:text-rose-200 text-xs font-semibold">
                  <div className="flex items-center gap-2">
                    <AlertCircle size={16} className="shrink-0" />
                    <span>{error}</span>
                  </div>
                  {photoUploadFailed && photoFile && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() => publishListing(true)}
                    >
                      Publish without photo
                    </Button>
                  )}
                </div>
              )}

              <Button type="submit" fullWidth disabled={isSubmitting}>
                {isSubmitting ? 'Publishing...' : editingListing ? 'Save Changes' : 'Publish Listing'}
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Marketplace;
