import React, { useState, useEffect } from 'react';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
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

const listingSchema = z.object({
  title: z.string().min(3, 'Title must be at least 3 characters').max(100, 'Title is too long'),
  description: z.string().min(10, 'Description must be at least 10 characters').max(1000, 'Description is too long'),
  price: z.number().min(0, 'Price cannot be negative'),
  currency: z.enum(['UGX', 'USD', 'KSh']),
  district: z.string().min(2).max(80),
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
  foundInLiveCatalogue: boolean;
  district: string;
  sourceUrl: string;
  sourceName: string;
  sourceReachable: boolean;
  priceNote: string;
  imageUrl?: string | null;
  checkedAt: string;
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
  createdAt: any;
}

const Marketplace: React.FC<{ defaultDistrict?: string }> = ({ defaultDistrict = 'Kabarole' }) => {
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
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    price: '',
    currency: 'UGX' as 'UGX' | 'USD' | 'KSh',
    district: defaultDistrict,
    category: 'Leaves' as Exclude<Category, 'All'>,
  });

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
    if (!auth.currentUser) {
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
        const data = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Listing[];
        data.sort((a, b) => {
          const aMs = typeof a.createdAt?.toMillis === 'function' ? a.createdAt.toMillis() : 0;
          const bMs = typeof b.createdAt?.toMillis === 'function' ? b.createdAt.toMillis() : 0;
          return bMs - aMs;
        });
        setListings(data);
        setLoading(false);
      },
      (err) => {
        console.error('Marketplace load error:', err);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [filter]);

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
    const haystack = `${item.title} ${item.description} ${item.seller} ${item.sourceName}`.toLowerCase();
    return matchesCategory && haystack.includes(search.toLowerCase());
  });

  const openCreateModal = () => {
    setEditingListing(null);
    setError(null);
    setFormData({
      title: '',
      description: '',
      price: '',
      currency: 'UGX',
      district: defaultDistrict,
      category: 'Leaves',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (listing: Listing) => {
    setEditingListing(listing);
    setError(null);
    setFormData({
      title: listing.title,
      description: listing.description,
      price: String(listing.price),
      currency: (listing.currency as 'UGX' | 'USD' | 'KSh') || 'UGX',
      district: listing.district || defaultDistrict,
      category: (listing.category as Exclude<Category, 'All'>) || 'Leaves',
    });
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) {
      setError('Sign in with Google in Profile & Settings to post community listings.');
      return;
    }

    try {
      setIsSubmitting(true);
      setError(null);
      setBannerError(null);

      const validated = listingSchema.parse({
        ...formData,
        price: parseFloat(formData.price),
      });

      if (editingListing) {
        await updateDoc(doc(db, 'listings', editingListing.id), {
          ...validated,
        });
        setSuccessMsg('Marketplace listing updated.');
      } else {
        await addDoc(collection(db, 'listings'), {
          uid: auth.currentUser.uid,
          authorName: auth.currentUser.displayName || 'Farmer',
          ...validated,
          status: 'Available',
          createdAt: serverTimestamp(),
        });
        setSuccessMsg('Listing published to the Uganda Tea Marketplace.');
      }

      setIsModalOpen(false);
      setEditingListing(null);
      setFormData({
        title: '',
        description: '',
        price: '',
        currency: 'UGX',
        district: defaultDistrict,
        category: 'Leaves',
      });
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err) {
      if (err instanceof z.ZodError) {
        setError(err.issues[0].message);
      } else {
        setError('Unable to save listing. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleStatus = async (listing: Listing) => {
    if (listing.uid !== auth.currentUser?.uid) return;
    const newStatus = listing.status === 'Available' ? 'Sold' : 'Available';
    setBannerError(null);
    try {
      await updateDoc(doc(db, 'listings', listing.id), { status: newStatus });
      setSuccessMsg(`Listing marked as ${newStatus}.`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      console.error('Listing update error:', err);
      setBannerError('Unable to update listing status right now.');
    }
  };

  const handleDeleteListing = async (listing: Listing) => {
    if (listing.uid !== auth.currentUser?.uid) return;
    setBannerError(null);
    try {
      await deleteDoc(doc(db, 'listings', listing.id));
      setConfirmDeleteId(null);
      setSuccessMsg('Listing removed from the marketplace.');
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      console.error('Listing delete error:', err);
      setBannerError('Unable to delete listing right now.');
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
          <p className="text-xs font-medium text-muted">Tea Trade & Farm Inputs</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">Marketplace</h1>
        </div>
        <Button onClick={openCreateModal}>
          <Plus size={18} />
          <span>Post Listing</span>
        </Button>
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

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-text-primary">Uganda farm supplies</h2>
              <Badge variant="success">External listings</Badge>
            </div>
            <p className="text-xs text-muted mt-1">Real supplier catalogue items relevant to tea farms · prices in UGX</p>
          </div>
          <p className="text-[11px] text-muted">
            {externalLoading ? 'Checking supplier catalogues…' : `${filteredExternalListings.length} items · checked ${externalCheckedAt ? new Date(externalCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'recently'}`}
          </p>
        </div>
        {filteredExternalListings.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredExternalListings.map((item) => {
              const fallbackImg = inferMarketplaceImage(item.title, item.category);
              return (
              <Card key={item.id} className="overflow-hidden flex flex-col justify-between gap-3 p-0">
                <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="block h-44 bg-surface-muted overflow-hidden" aria-label={`View ${item.title} at supplier`}>
                  <img
                    src={item.imageUrl || fallbackImg}
                    alt={item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (img.src !== fallbackImg) img.src = fallbackImg;
                    }}
                    className="w-full h-full object-cover"
                  />
                </a>
                <div className="space-y-2 px-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-primary">{item.category} · {item.district}</span>
                    <Badge variant="success">Supplier listing</Badge>
                  </div>
                  <h3 className="text-base font-bold text-text-primary">{item.title}</h3>
                  <p className="text-sm text-text-secondary leading-relaxed">{item.description}</p>
                  <p className="text-lg font-bold text-text-primary tabular-nums">{item.priceLabel || `${item.currency} ${Number(item.price).toLocaleString()}`}</p>
                  <p className="text-[11px] text-muted">{item.priceNote}</p>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-border pt-3 px-5 pb-5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-text-primary truncate">{item.seller}</p>
                    <p className="text-[11px] text-muted">{item.sourceReachable && item.foundInLiveCatalogue ? 'Found in live supplier catalogue' : item.sourceReachable ? 'Catalogue page reachable · confirm item' : 'Supplier page temporarily unreachable'}</p>
                  </div>
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 inline-flex items-center justify-center rounded-xl px-3 py-2 min-h-[38px] bg-primary text-black text-xs font-bold hover:opacity-90"
                  >
                    View supplier
                  </a>
                </div>
              </Card>
              );
            })}
          </div>
        ) : externalLoading ? (
          <p className="text-xs text-muted">Loading external supplier listings…</p>
        ) : (
          <p className="text-xs text-muted">No supplier items match this filter. Try All or clear search.</p>
        )}
        <p className="text-[11px] text-muted">These are third-party catalogue listings, not ChaiQ stock. Prices and availability can change; confirm directly with the supplier before paying.</p>
      </section>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
      ) : filteredListings.length === 0 ? (
        <Card className="py-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-surface-muted text-muted flex items-center justify-center mx-auto">
            <ShoppingBag size={24} />
          </div>
          <div className="space-y-1">
            <p className="text-base font-bold text-text-primary">No listings found</p>
            <p className="text-xs text-muted">
              Try clearing your search filter or post the first listing in this category.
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
            const isOwner = listing.uid === auth.currentUser?.uid;
            return (
              <Card
                key={listing.id}
                className={cn(
                  'flex flex-col justify-between gap-4 p-5',
                  listing.status === 'Sold' && 'opacity-75 bg-surface-muted/70'
                )}
              >
                <div className="space-y-3">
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

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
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

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-secondary">Title</label>
                <input
                  required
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
                  rows={3}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Describe quality, quantity, pickup point, and availability..."
                  className="w-full bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 flex items-center gap-2 text-rose-700 dark:text-rose-200 text-xs font-semibold">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" fullWidth disabled={isSubmitting}>
                {isSubmitting ? 'Publishing...' : 'Publish Listing'}
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Marketplace;
