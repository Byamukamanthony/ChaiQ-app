import React, { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  MapPin,
  Plus,
  Sprout,
  CheckCircle2,
  AlertCircle,
  X,
  Building2,
  Layers,
  SlidersHorizontal,
  Pencil,
  Trash2,
  Camera,
} from 'lucide-react';
import {
  db,
  collection,
  addDoc,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  Timestamp,
  limit,
  onSnapshot,
  orderBy,
  query,
  handleFirestoreError,
  formatFriendlyFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { Farm, FarmPlot, Organisation, UserProfile, WeatherData } from '../../types/agritech';
import {
  UGANDA_TEA_DISTRICTS,
  UGANDA_TEA_VARIETIES,
  TEA_GROWTH_STAGES,
} from '../../lib/ugandaData';
import Card from '../Card';
import Button from '../Button';
import Badge from '../Badge';
import { logAuditEvent } from '../../lib/auditService';
import {
  deleteLocalFarm,
  deleteLocalPlot,
  getLocalEnvironmentalReadings,
  saveLocalEnvironmentalReading,
  saveLocalFarm,
  saveLocalPlot,
} from '../../lib/localFarmStore';

const profileSchema = z.object({
  displayName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  phone: z.string().trim().max(30).optional(),
  district: z.string().min(2).max(80),
  subCounty: z.string().trim().max(80).optional(),
  preferredLanguage: z.enum(['English', 'Luganda', 'Runyankore', 'Swahili']),
  organisationId: z.string().max(128).optional(),
});

const farmSchema = z.object({
  name: z.string().trim().min(2, 'Farm name must be at least 2 characters').max(120),
  district: z.string().min(2).max(80),
  subCounty: z.string().trim().max(80).optional(),
  parish: z.string().trim().max(80).optional(),
  acreage: z.number().positive('Acreage must be greater than 0').max(50000),
  elevationMeters: z.number().min(0, 'Elevation cannot be negative').max(5000).optional(),
});

const plotSchema = z.object({
  name: z.string().trim().min(1, 'Plot name is required').max(100),
  teaVariety: z.string().min(1).max(80),
  areaAcres: z.number().positive('Area must be greater than 0').max(10000),
  growthStage: z.string().min(1).max(80),
  healthScore: z.number().min(0).max(100).optional(),
});

const optionalReading = (min: number, max: number, label: string) =>
  z.preprocess(
    (value) => value === '' || value === undefined || value === null ? undefined : Number(value),
    z.number().min(min, `${label} must be at least ${min}`).max(max, `${label} must be at most ${max}`).optional()
  );

const soilSchema = z.object({
  soilMoisture: z.number().min(0, 'Moisture must be 0–100%').max(100),
  soilPh: z.number().min(0, 'pH must be 0–14').max(14),
  airTempC: optionalReading(-10, 60, 'Air temperature'),
  soilTempC: optionalReading(-5, 60, 'Soil temperature'),
  humidityPct: optionalReading(0, 100, 'Relative humidity'),
  rainfallMm: optionalReading(0, 2000, 'Rainfall'),
  nitrogenLevel: z.enum(['Low', 'Good', 'Optimal']),
  healthScore: z.number().min(0).max(100),
});

interface FarmerFarmsViewProps {
  profile: UserProfile;
  farms: Farm[];
  plotsByFarm: Record<string, FarmPlot[]>;
  organisations: Organisation[];
  weather?: WeatherData | null;
  onProfileUpdated: (updated: UserProfile) => void;
  onScanFarm?: (farmId: string) => void;
  autoOpenSoil?: boolean;
  onSoilOpened?: () => void;
}

export default function FarmerFarmsView({
  profile,
  farms,
  plotsByFarm,
  organisations,
  weather = null,
  onProfileUpdated,
  onScanFarm,
  autoOpenSoil = false,
  onSoilOpened,
}: FarmerFarmsViewProps) {
  const [showFarmModal, setShowFarmModal] = useState(false);
  const [editingFarm, setEditingFarm] = useState<Farm | null>(null);
  const [confirmDeleteFarmId, setConfirmDeleteFarmId] = useState<string | null>(null);

  const [plotModalFarmId, setPlotModalFarmId] = useState<string | null>(null);
  const [editingPlot, setEditingPlot] = useState<FarmPlot | null>(null);
  const [confirmDeletePlotId, setConfirmDeletePlotId] = useState<string | null>(null);

  const [soilModalFarm, setSoilModalFarm] = useState<Farm | null>(null);
  const [environmentHistory, setEnvironmentHistory] = useState<Array<{ id: string; airTempC?: number; soilTempC?: number; humidityPct?: number; rainfallMm?: number; soilMoisture?: number; soilPh?: number; nitrogenLevel?: 'Low' | 'Good' | 'Optimal'; healthScore?: number; createdAt?: any; source?: string }>>([]);
  const [savingProfile, setSavingProfile] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [profileForm, setProfileForm] = useState({
    displayName: profile.displayName || '',
    phone: profile.phone || '',
    district: profile.district || 'Kampala',
    subCounty: profile.subCounty || '',
    preferredLanguage: profile.preferredLanguage || 'English',
    organisationId: profile.organisationId || '',
  });

  useEffect(() => {
    setProfileForm({
      displayName: profile.displayName || '',
      phone: profile.phone || '',
      district: profile.district || 'Kampala',
      subCounty: profile.subCounty || '',
      preferredLanguage: profile.preferredLanguage || 'English',
      organisationId: profile.organisationId || '',
    });
  }, [
    profile.uid,
    profile.displayName,
    profile.phone,
    profile.district,
    profile.subCounty,
    profile.preferredLanguage,
    profile.organisationId,
  ]);

  const [farmForm, setFarmForm] = useState({
    name: '',
    district: profile.district || 'Kampala',
    subCounty: profile.subCounty || '',
    parish: '',
    acreage: '',
    elevationMeters: '',
  });

  const [plotForm, setPlotForm] = useState({
    name: '',
    teaVariety: UGANDA_TEA_VARIETIES[0] as string,
    areaAcres: '',
    growthStage: TEA_GROWTH_STAGES[0] as string,
    healthScore: '',
  });

  const [soilForm, setSoilForm] = useState({
    soilMoisture: '',
    soilPh: '',
    airTempC: '',
    soilTempC: '',
    humidityPct: '',
    rainfallMm: '',
    nitrogenLevel: 'Good' as 'Low' | 'Good' | 'Optimal',
    healthScore: '',
  });

  const openSoilModal = (farm: Farm) => {
    setSoilForm({
      soilMoisture: farm.soilMoisture !== undefined ? String(farm.soilMoisture) : '',
      soilPh: farm.soilPh !== undefined ? String(farm.soilPh) : '',
      airTempC: farm.airTempC !== undefined ? String(farm.airTempC) : '',
      soilTempC: farm.soilTempC !== undefined ? String(farm.soilTempC) : '',
      humidityPct: farm.humidityPct !== undefined ? String(farm.humidityPct) : '',
      rainfallMm: farm.rainfallMm !== undefined ? String(farm.rainfallMm) : '',
      nitrogenLevel: farm.nitrogenLevel || 'Good',
      healthScore: farm.healthScore !== undefined ? String(farm.healthScore) : '',
    });
    setSoilModalFarm(farm);
  };

  useEffect(() => {
    if (!soilModalFarm?.id) {
      setEnvironmentHistory([]);
      return;
    }
    if (profile.uid === 'guest-local') {
      setEnvironmentHistory(getLocalEnvironmentalReadings(soilModalFarm.id).slice(0, 8));
      return;
    }
    const readingsPath = `farms/${soilModalFarm.id}/environmentalReadings`;
    const readingsQuery = query(
      collection(db, readingsPath),
      orderBy('createdAt', 'desc'),
      limit(8)
    );
    return onSnapshot(
      readingsQuery,
      (snapshot) => setEnvironmentHistory(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as any))),
      (error) => {
        setEnvironmentHistory([]);
        handleFirestoreError(error, OperationType.LIST, readingsPath);
      }
    );
  }, [soilModalFarm?.id, profile.uid]);

  useEffect(() => {
    if (!autoOpenSoil) return;
    if (farms.length > 0 && !soilModalFarm) {
      openSoilModal(farms[0]);
      onSoilOpened?.();
    } else if (farms.length === 0 && !showFarmModal) {
      openAddFarmModal();
      onSoilOpened?.();
    }
  }, [autoOpenSoil, farms, soilModalFarm, showFarmModal, onSoilOpened]);

  const openAddFarmModal = () => {
    setEditingFarm(null);
    setFarmForm({
      name: '',
      district: profile.district || 'Kampala',
      subCounty: profile.subCounty || '',
      parish: '',
      acreage: '',
      elevationMeters: '',
    });
    setShowFarmModal(true);
  };

  const openEditFarmModal = (farm: Farm) => {
    setEditingFarm(farm);
    setFarmForm({
      name: farm.name,
      district: farm.district || profile.district || 'Kampala',
      subCounty: farm.subCounty || '',
      parish: farm.parish || '',
      acreage: String(farm.acreage ?? ''),
      elevationMeters: farm.elevationMeters !== undefined ? String(farm.elevationMeters) : '',
    });
    setShowFarmModal(true);
  };

  const openAddPlotModal = (farmId: string) => {
    setEditingPlot(null);
    setPlotForm({
      name: '',
      teaVariety: UGANDA_TEA_VARIETIES[0] as string,
      areaAcres: '',
      growthStage: TEA_GROWTH_STAGES[0] as string,
      healthScore: '',
    });
    setPlotModalFarmId(farmId);
  };

  const openEditPlotModal = (plot: FarmPlot) => {
    setEditingPlot(plot);
    setPlotForm({
      name: plot.name,
      teaVariety: plot.teaVariety || (UGANDA_TEA_VARIETIES[0] as string),
      areaAcres: String(plot.areaAcres ?? ''),
      growthStage: plot.growthStage || (TEA_GROWTH_STAGES[0] as string),
      healthScore: plot.healthScore !== undefined ? String(plot.healthScore) : '',
    });
    setPlotModalFarmId(plot.farmId);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const parsed = profileSchema.parse(profileForm);
      const selectedOrg = organisations.find((o) => o.id === parsed.organisationId);
      const updates: Record<string, any> = {
        displayName: parsed.displayName,
        phone: parsed.phone || '',
        district: parsed.district,
        subCounty: parsed.subCounty || '',
        location: `${parsed.district}, Uganda`,
        preferredLanguage: parsed.preferredLanguage,
        updatedAt: Timestamp.now(),
      };

      const safeRole = profile.role || 'farmer';
      const targetOrgId = parsed.organisationId || '';
      const orgChanged = targetOrgId !== (profile.organisationId || '');
      if (safeRole === 'farmer' || !orgChanged) {
        if (targetOrgId) {
          updates.organisationId = targetOrgId;
          updates.organisationName = selectedOrg?.name || '';
        } else if (safeRole === 'farmer' && profile.organisationId) {
          updates.organisationId = '';
          updates.organisationName = '';
        }
      }

      if (profile.uid === 'guest-local') {
        try {
          const prev = JSON.parse(localStorage.getItem('chaiq_guest_profile_v1') || '{}');
          localStorage.setItem('chaiq_guest_profile_v1', JSON.stringify({ ...prev, ...updates }));
          localStorage.setItem('chaiq_location_mode', 'manual');
          localStorage.setItem('chaiq_manual_district', parsed.district);
        } catch {
          // Ignore storage errors
        }
        onProfileUpdated({ ...profile, ...updates });
        setFeedback({ type: 'success', message: 'Farmer registration profile saved.' });
        return;
      }

      const profilePath = `users/${profile.uid}`;
      const profileRef = doc(db, 'users', profile.uid);
      try {
        await updateDoc(profileRef, updates);
      } catch (writeErr: any) {
        if (writeErr?.code === 'not-found') {
          try {
            await setDoc(profileRef, {
              ...profile,
              ...updates,
              organisationId: '',
              organisationName: '',
              createdAt: profile.createdAt || Timestamp.now(),
            });
            if (safeRole === 'farmer' && targetOrgId) {
              await updateDoc(profileRef, {
                organisationId: targetOrgId,
                organisationName: selectedOrg?.name || '',
                updatedAt: Timestamp.now(),
              });
            }
          } catch (createErr) {
            handleFirestoreError(createErr, OperationType.WRITE, profilePath);
          }
        } else {
          handleFirestoreError(writeErr, OperationType.UPDATE, profilePath);
        }
      }
      try {
        localStorage.setItem('chaiq_location_mode', 'manual');
        localStorage.setItem('chaiq_manual_district', parsed.district);
      } catch {
        // Ignore storage errors
      }
      onProfileUpdated({ ...profile, ...updates });
      await logAuditEvent({
        action: 'UPDATE_FARMER_PROFILE',
        entityType: 'user',
        entityId: profile.uid,
        organisationId: targetOrgId || undefined,
        actorRole: safeRole,
        details: `Updated farmer profile (${parsed.district}, Uganda)`,
      });
      setFeedback({ type: 'success', message: 'Farmer registration profile saved.' });
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFeedback({ type: 'error', message: err.issues[0].message });
      } else {
        setFeedback({
          type: 'error',
          message: formatFriendlyFirestoreError(err, 'Unable to save profile updates. Please check connection and try again.'),
        });
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveFarm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const elevParsed = farmForm.elevationMeters.trim()
        ? parseFloat(farmForm.elevationMeters)
        : undefined;
      const acreageParsed = parseFloat(farmForm.acreage);

      const parsed = farmSchema.parse({
        name: farmForm.name,
        district: farmForm.district,
        subCounty: farmForm.subCounty || undefined,
        parish: farmForm.parish || undefined,
        acreage: Number.isFinite(acreageParsed) ? acreageParsed : 0,
        elevationMeters: elevParsed !== undefined && Number.isFinite(elevParsed) ? elevParsed : undefined,
      });

      if (editingFarm) {
        const updates: Record<string, any> = {
          name: parsed.name,
          district: parsed.district,
          acreage: parsed.acreage,
          subCounty: parsed.subCounty || '',
          parish: parsed.parish || '',
          updatedAt: Timestamp.now(),
        };
        if (parsed.elevationMeters !== undefined) {
          updates.elevationMeters = parsed.elevationMeters;
        }
        if (profile.uid === 'guest-local') {
          saveLocalFarm({ ...editingFarm, ...updates } as Farm);
        } else {
          const farmPath = `farms/${editingFarm.id}`;
          try {
            await updateDoc(doc(db, 'farms', editingFarm.id), updates);
          } catch (writeErr) {
            handleFirestoreError(writeErr, OperationType.UPDATE, farmPath);
          }
        }
        setShowFarmModal(false);
        setEditingFarm(null);
        setFeedback({ type: 'success', message: `Farm "${parsed.name}" updated.` });
      } else {
        const safeFarmerName = (profile.displayName || 'Tea Farmer').trim().slice(0, 100) || 'Tea Farmer';
        const payload: Record<string, any> = {
          farmerId: profile.uid,
          farmerName: safeFarmerName,
          name: parsed.name,
          district: parsed.district,
          acreage: parsed.acreage,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        if (profile.organisationId) payload.organisationId = profile.organisationId;
        if (parsed.subCounty) payload.subCounty = parsed.subCounty;
        if (parsed.parish) payload.parish = parsed.parish;
        if (parsed.elevationMeters !== undefined) payload.elevationMeters = parsed.elevationMeters;

        if (profile.uid === 'guest-local') {
          saveLocalFarm({ ...payload, id: `local-${Date.now()}` } as Farm);
        } else {
          try {
            await addDoc(collection(db, 'farms'), payload);
          } catch (createErr) {
            handleFirestoreError(createErr, OperationType.CREATE, 'farms');
          }
        }
        setShowFarmModal(false);
        setFeedback({ type: 'success', message: `Farm "${parsed.name}" registered.` });
      }
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFeedback({ type: 'error', message: err.issues[0].message });
      } else {
        setFeedback({
          type: 'error',
          message: formatFriendlyFirestoreError(err, 'Unable to save farm record.'),
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteFarm = async (farm: Farm) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      if (profile.uid === 'guest-local') {
        deleteLocalFarm(farm.id);
      } else {
        const childPlots = plotsByFarm[farm.id] || [];
        for (const plot of childPlots) {
          const plotPath = `farms/${farm.id}/plots/${plot.id}`;
          try {
            await deleteDoc(doc(db, `farms/${farm.id}/plots`, plot.id));
          } catch (delPlotErr) {
            handleFirestoreError(delPlotErr, OperationType.DELETE, plotPath);
          }
        }
        try {
          await deleteDoc(doc(db, 'farms', farm.id));
        } catch (delFarmErr) {
          handleFirestoreError(delFarmErr, OperationType.DELETE, `farms/${farm.id}`);
        }
      }
      setConfirmDeleteFarmId(null);
      setFeedback({ type: 'success', message: `Farm "${farm.name}" deleted.` });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFriendlyFirestoreError(err, 'Unable to delete farm.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateSoil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!soilModalFarm) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const parsed = soilSchema.parse({
        soilMoisture: parseFloat(soilForm.soilMoisture),
        soilPh: parseFloat(soilForm.soilPh),
        airTempC: soilForm.airTempC,
        soilTempC: soilForm.soilTempC,
        humidityPct: soilForm.humidityPct,
        rainfallMm: soilForm.rainfallMm,
        nitrogenLevel: soilForm.nitrogenLevel,
        healthScore: parseFloat(soilForm.healthScore),
      });

      const readingValues = Object.fromEntries(
        Object.entries(parsed).filter(([, value]) => value !== undefined)
      );
      if (profile.uid === 'guest-local') {
        saveLocalEnvironmentalReading(soilModalFarm.id, readingValues);
        setEnvironmentHistory(getLocalEnvironmentalReadings(soilModalFarm.id).slice(0, 8));
      } else {
        const recordedAt = Timestamp.now();
        const farmPath = `farms/${soilModalFarm.id}`;
        try {
          await updateDoc(doc(db, 'farms', soilModalFarm.id), {
            ...readingValues,
            updatedAt: recordedAt,
          });
        } catch (updateErr) {
          handleFirestoreError(updateErr, OperationType.UPDATE, farmPath);
        }
        const readingsPath = `farms/${soilModalFarm.id}/environmentalReadings`;
        try {
          const safeFarmerName =
            (soilModalFarm.farmerName || profile.displayName || 'Tea Farmer').trim().slice(0, 100) ||
            'Tea Farmer';
          await addDoc(collection(db, readingsPath), {
            ...readingValues,
            farmId: soilModalFarm.id,
            farmerId: soilModalFarm.farmerId,
            farmerName: safeFarmerName,
            ...(soilModalFarm.organisationId ? { organisationId: soilModalFarm.organisationId } : {}),
            recordedBy: profile.uid,
            source: 'manual',
            createdAt: recordedAt,
          });
        } catch (historyError) {
          handleFirestoreError(historyError, OperationType.CREATE, readingsPath);
        }
      }

      setSoilModalFarm(null);
      setFeedback({ type: 'success', message: `Updated soil metrics for "${soilModalFarm.name}".` });
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFeedback({ type: 'error', message: err.issues[0].message });
      } else {
        setFeedback({
          type: 'error',
          message: formatFriendlyFirestoreError(err, 'Unable to update soil readings.'),
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plotModalFarmId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const areaParsed = parseFloat(plotForm.areaAcres);
      const hasHealthInput = plotForm.healthScore.trim() !== '';
      const healthParsed = hasHealthInput ? parseFloat(plotForm.healthScore) : undefined;

      const parsed = plotSchema.parse({
        name: plotForm.name,
        teaVariety: plotForm.teaVariety,
        areaAcres: Number.isFinite(areaParsed) ? areaParsed : 0,
        growthStage: plotForm.growthStage,
        healthScore:
          healthParsed !== undefined && Number.isFinite(healthParsed)
            ? Math.round(healthParsed)
            : undefined,
      });

      if (editingPlot) {
        const plotUpdates: Record<string, any> = {
          name: parsed.name,
          teaVariety: parsed.teaVariety,
          areaAcres: parsed.areaAcres,
          growthStage: parsed.growthStage,
        };
        if (parsed.healthScore !== undefined) {
          plotUpdates.healthScore = parsed.healthScore;
        }
        if (profile.uid === 'guest-local') {
          saveLocalPlot(plotModalFarmId, { ...editingPlot, ...plotUpdates } as FarmPlot);
        } else {
          const plotPath = `farms/${plotModalFarmId}/plots/${editingPlot.id}`;
          try {
            await updateDoc(doc(db, `farms/${plotModalFarmId}/plots`, editingPlot.id), plotUpdates);
          } catch (updateErr) {
            handleFirestoreError(updateErr, OperationType.UPDATE, plotPath);
          }
        }
        setPlotModalFarmId(null);
        setEditingPlot(null);
        setFeedback({ type: 'success', message: `Tea block "${parsed.name}" updated.` });
      } else {
        const targetFarm = farms.find((f) => f.id === plotModalFarmId);
        const payload: Record<string, any> = {
          farmId: plotModalFarmId,
          farmerId: profile.uid,
          name: parsed.name,
          teaVariety: parsed.teaVariety,
          areaAcres: parsed.areaAcres,
          growthStage: parsed.growthStage,
          createdAt: Timestamp.now(),
        };
        if (parsed.healthScore !== undefined) {
          payload.healthScore = parsed.healthScore;
        }
        if (targetFarm?.organisationId || profile.organisationId) {
          payload.organisationId = targetFarm?.organisationId || profile.organisationId;
        }

        if (profile.uid === 'guest-local') {
          saveLocalPlot(plotModalFarmId, { ...payload, id: `local-plot-${Date.now()}` } as FarmPlot);
        } else {
          const plotsPath = `farms/${plotModalFarmId}/plots`;
          try {
            await addDoc(collection(db, plotsPath), payload);
          } catch (createErr) {
            handleFirestoreError(createErr, OperationType.CREATE, plotsPath);
          }
        }
        setPlotModalFarmId(null);
        setFeedback({ type: 'success', message: `Tea block "${parsed.name}" added.` });
      }
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFeedback({ type: 'error', message: err.issues[0].message });
      } else {
        setFeedback({
          type: 'error',
          message: formatFriendlyFirestoreError(err, 'Unable to save tea plot.'),
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePlot = async (farmId: string, plot: FarmPlot) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      if (profile.uid === 'guest-local') {
        deleteLocalPlot(farmId, plot.id);
      } else {
        const plotPath = `farms/${farmId}/plots/${plot.id}`;
        try {
          await deleteDoc(doc(db, `farms/${farmId}/plots`, plot.id));
        } catch (delErr) {
          handleFirestoreError(delErr, OperationType.DELETE, plotPath);
        }
      }
      setConfirmDeletePlotId(null);
      setFeedback({ type: 'success', message: `Plot "${plot.name}" removed.` });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFriendlyFirestoreError(err, 'Unable to delete plot.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-28 md:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted">Uganda Farmer & Farm Registry</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">My Farms & Profile</h1>
        </div>
        <Button onClick={openAddFarmModal}>
          <Plus size={18} />
          <span>Register Farm</span>
        </Button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm font-medium flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-800/70 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800/70 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={18} className="shrink-0" />
          ) : (
            <AlertCircle size={18} className="shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Registered Farms & Plots (Elevated first on mobile for fast field access) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-text-primary">Registered Tea Farms ({farms.length})</h2>
        </div>

        {farms.length === 0 ? (
          <Card className="p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-accent text-primary flex items-center justify-center mx-auto">
              <Sprout size={24} />
            </div>
            <div className="space-y-1">
              <p className="text-base font-bold text-text-primary">No farms registered yet</p>
              <p className="text-xs text-muted max-w-sm mx-auto">
                Add your tea farm and blocks so observations, follow-ups, and weather insights map directly to your plots.
              </p>
            </div>
            <div>
              <Button size="sm" onClick={openAddFarmModal}>
                <Plus size={16} />
                <span>Register First Farm</span>
              </Button>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {farms.map((farm) => {
              const plots = plotsByFarm[farm.id] || [];
              return (
                <Card key={farm.id} className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-base font-bold text-text-primary truncate">{farm.name}</h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={12} />
                          {farm.district}
                          {farm.subCounty ? `, ${farm.subCounty}` : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{farm.acreage} acres</span>
                      </div>
                    </div>
                    <Badge
                      variant={
                        farm.healthScore === undefined
                          ? 'neutral'
                          : farm.healthScore >= 75
                          ? 'success'
                          : farm.healthScore >= 50
                          ? 'warning'
                          : 'danger'
                      }
                      className="tabular-nums shrink-0"
                    >
                      {farm.healthScore !== undefined ? `${farm.healthScore}% Health` : 'Unassessed'}
                    </Badge>
                  </div>

                  {/* Farm Soil Snapshot + Quick Edit */}
                  <div className="flex items-center justify-between gap-2 text-xs bg-background rounded-2xl px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-3 text-text-secondary tabular-nums">
                      <span>
                        Moisture:{' '}
                        <strong className="text-text-primary">
                          {farm.soilMoisture !== undefined
                            ? `${farm.soilMoisture}%`
                            : weather?.soilMoisturePct !== undefined
                            ? `${weather.soilMoisturePct}% · Area`
                            : 'Not logged'}
                        </strong>
                      </span>
                      <span>
                        pH:{' '}
                        <strong className="text-text-primary">
                          {farm.soilPh !== undefined
                            ? farm.soilPh
                            : weather?.soilPh !== undefined
                            ? `${weather.soilPh} · Area`
                            : '--'}
                        </strong>
                      </span>
                      <span>
                        N:{' '}
                        <strong className="text-text-primary">
                          {farm.nitrogenLevel ||
                            (weather?.nitrogenLevel ? `${weather.nitrogenLevel} · Area` : '--')}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openSoilModal(farm)}
                      className="min-h-[32px] px-2 text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <SlidersHorizontal size={12} />
                      <span>Update Soil</span>
                    </button>
                  </div>

                  {/* Farm Actions Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {onScanFarm && (
                        <Button size="sm" onClick={() => onScanFarm(farm.id)}>
                          <Camera size={14} />
                          <span>Scan Farm</span>
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => openEditFarmModal(farm)}>
                        <Pencil size={13} />
                        <span>Edit</span>
                      </Button>
                    </div>

                    {confirmDeleteFarmId === farm.id ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={submitting}
                          onClick={() => handleDeleteFarm(farm)}
                        >
                          Confirm Delete
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDeleteFarmId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete ${farm.name}`}
                        onClick={() => setConfirmDeleteFarmId(farm.id)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-background text-muted hover:text-danger transition-colors cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>

                  {/* Tea Blocks / Plots */}
                  <div className="pt-3 border-t border-border space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-text-secondary inline-flex items-center gap-1.5">
                        <Layers size={14} className="text-primary" />
                        Tea Blocks / Plots ({plots.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => openAddPlotModal(farm.id)}
                        className="min-h-[34px] px-2 text-xs font-semibold text-primary hover:underline cursor-pointer"
                      >
                        + Add Plot
                      </button>
                    </div>

                    {plots.length === 0 ? (
                      <p className="text-xs text-muted">No blocks recorded yet.</p>
                    ) : (
                      <div className="divide-y divide-border">
                        {plots.map((plot) => (
                          <div key={plot.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-text-primary truncate">{plot.name}</p>
                              <p className="text-muted truncate">
                                {plot.teaVariety} · {plot.growthStage || 'Active'} ·{' '}
                                <span className="tabular-nums">{plot.areaAcres} ac</span>
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-bold text-primary tabular-nums">
                                {plot.healthScore !== undefined ? `${plot.healthScore}%` : '--'}
                              </span>
                              <button
                                type="button"
                                aria-label={`Edit plot ${plot.name}`}
                                onClick={() => openEditPlotModal(plot)}
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted hover:text-text-primary cursor-pointer"
                              >
                                <Pencil size={13} />
                              </button>
                              {confirmDeletePlotId === plot.id ? (
                                <button
                                  type="button"
                                  onClick={() => handleDeletePlot(farm.id, plot)}
                                  className="px-2 py-1 rounded-lg bg-danger/10 text-danger font-semibold cursor-pointer"
                                >
                                  Delete
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  aria-label={`Remove plot ${plot.name}`}
                                  onClick={() => setConfirmDeletePlotId(plot.id)}
                                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted hover:text-danger cursor-pointer"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Farmer Registration Card */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-text-primary">Farmer Registration Details</h2>
            <p className="text-xs text-muted">Keep your district and cooperative affiliation up to date</p>
          </div>
          <Badge variant="info">{(profile?.role || 'farmer').replace(/_/g, ' ')}</Badge>
        </div>

        <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text-secondary">Full Name</label>
            <input
              required
              type="text"
              value={profileForm.displayName}
              onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })}
              className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text-secondary">Phone Number (Uganda)</label>
            <input
              type="tel"
              placeholder="+256 7XX XXX XXX"
              value={profileForm.phone}
              onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
              className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text-secondary">District</label>
            <select
              value={profileForm.district}
              onChange={(e) => setProfileForm({ ...profileForm, district: e.target.value })}
              className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {UGANDA_TEA_DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text-secondary">Sub-County</label>
            <input
              type="text"
              placeholder="e.g. Hakibale"
              value={profileForm.subCounty}
              onChange={(e) => setProfileForm({ ...profileForm, subCounty: e.target.value })}
              className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text-secondary">Preferred Voice Language</label>
            <select
              value={profileForm.preferredLanguage}
              onChange={(e) => setProfileForm({ ...profileForm, preferredLanguage: e.target.value as any })}
              className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="English">English</option>
              <option value="Luganda">Luganda</option>
              <option value="Runyankore">Runyankore</option>
              <option value="Swahili">Swahili</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text-secondary">Cooperative / Organisation</label>
            <div className="relative">
              <Building2 size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
              <select
                disabled={(profile.role || 'farmer') !== 'farmer'}
                value={profileForm.organisationId}
                onChange={(e) => setProfileForm({ ...profileForm, organisationId: e.target.value })}
                className="w-full min-h-[44px] bg-surface border border-border rounded-xl pl-9 pr-3 text-sm text-text-primary disabled:opacity-65 focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">Independent Smallholder (No Organisation)</option>
                {organisations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.district})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="sm:col-span-2 flex justify-end pt-1">
            <Button type="submit" disabled={savingProfile} fullWidth className="sm:w-auto">
              {savingProfile ? 'Saving...' : 'Save Registration Profile'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Add / Edit Farm Modal (Mobile Bottom-Sheet Ergonomics) */}
      {showFarmModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">
                {editingFarm ? 'Edit Tea Farm' : 'Register Tea Farm'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowFarmModal(false);
                  setEditingFarm(null);
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveFarm} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-secondary">Farm Name</label>
                <input
                  required
                  type="text"
                  placeholder="e.g. Rwenzori Ridge Estate"
                  value={farmForm.name}
                  onChange={(e) => setFarmForm({ ...farmForm, name: e.target.value })}
                  className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">District</label>
                  <select
                    value={farmForm.district}
                    onChange={(e) => setFarmForm({ ...farmForm, district: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {UGANDA_TEA_DISTRICTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Acreage</label>
                  <input
                    required
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={farmForm.acreage}
                    onChange={(e) => setFarmForm({ ...farmForm, acreage: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Sub-County</label>
                  <input
                    type="text"
                    placeholder="e.g. Kijura"
                    value={farmForm.subCounty}
                    onChange={(e) => setFarmForm({ ...farmForm, subCounty: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Elevation (m)</label>
                  <input
                    type="number"
                    min="0"
                    max="5000"
                    value={farmForm.elevationMeters}
                    onChange={(e) => setFarmForm({ ...farmForm, elevationMeters: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <Button type="submit" fullWidth disabled={submitting}>
                {submitting ? 'Saving...' : editingFarm ? 'Save Changes' : 'Save Farm Record'}
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Update Soil Readings Modal */}
      {soilModalFarm && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-text-primary">Field & Soil Readings</h3>
                <p className="text-xs text-muted">{soilModalFarm.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setSoilModalFarm(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleUpdateSoil} className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
              <p className="text-xs text-muted">Enter readings from field instruments or lab tests. Leave unavailable measurements blank; ChaiQ will not invent sensor readings.</p>
              <div className="grid grid-cols-2 gap-3">
                {([
                  ['airTempC', 'Air Temperature (°C)', '-10', '60', 'e.g. 24'],
                  ['soilTempC', 'Soil Temperature (°C)', '-5', '60', 'e.g. 21'],
                  ['humidityPct', 'Relative Humidity (%)', '0', '100', 'e.g. 78'],
                  ['rainfallMm', 'Rainfall (mm)', '0', '2000', 'e.g. 12'],
                ] as const).map(([key, label, min, max, placeholder]) => (
                  <div key={key} className="space-y-1.5">
                    <label className="text-xs font-semibold text-text-secondary">{label}</label>
                    <input
                      type="number"
                      min={min}
                      max={max}
                      step="0.1"
                      placeholder={placeholder}
                      value={soilForm[key]}
                      onChange={(e) => setSoilForm({ ...soilForm, [key]: e.target.value })}
                      className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Soil Moisture (%)</label>
                  <input
                    required
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={soilForm.soilMoisture}
                    onChange={(e) => setSoilForm({ ...soilForm, soilMoisture: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Soil pH (Tea: 4.5–5.8)</label>
                  <input
                    required
                    type="number"
                    min="0"
                    max="14"
                    step="0.1"
                    value={soilForm.soilPh}
                    onChange={(e) => setSoilForm({ ...soilForm, soilPh: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Nitrogen Status</label>
                  <select
                    value={soilForm.nitrogenLevel}
                    onChange={(e) => setSoilForm({ ...soilForm, nitrogenLevel: e.target.value as any })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="Low">Low</option>
                    <option value="Good">Good</option>
                    <option value="Optimal">Optimal</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Canopy Health (%)</label>
                  <input
                    required
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={soilForm.healthScore}
                    onChange={(e) => setSoilForm({ ...soilForm, healthScore: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <Button type="submit" fullWidth disabled={submitting}>
                {submitting ? 'Saving...' : 'Save Field Readings'}
              </Button>
            </form>
            <section className="border-t border-border pt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-text-primary">Recent Reading History</h4>
                <span className="text-[11px] text-muted">Latest 8 records</span>
              </div>
              {environmentHistory.length === 0 ? (
                <p className="text-xs text-muted py-2">No historical readings yet. Each successful save will be recorded here.</p>
              ) : (
                <div className="space-y-2">
                  {environmentHistory.map((reading) => (
                    <div key={reading.id} className="rounded-xl border border-border bg-background p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-text-primary">
                          {reading.createdAt?.toDate ? reading.createdAt.toDate().toLocaleString() : 'Recorded date unavailable'}
                        </span>
                        <Badge variant="neutral">{reading.source === 'device' ? 'Sensor' : 'Manual'}</Badge>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-text-secondary">
                        {([['Air', reading.airTempC, '°C'], ['Soil temp', reading.soilTempC, '°C'], ['Humidity', reading.humidityPct, '%'], ['Rainfall', reading.rainfallMm, 'mm'], ['Moisture', reading.soilMoisture, '%'], ['Soil pH', reading.soilPh, '']] as const).map(([label, value, unit]) => (
                          <div key={label}><span className="text-muted">{label}: </span><strong className="text-text-primary tabular-nums">{value === undefined ? '—' : `${value}${unit}`}</strong></div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Add / Edit Plot Modal */}
      {plotModalFarmId && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">
                {editingPlot ? 'Edit Tea Block / Plot' : 'Add Tea Block / Plot'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPlotModalFarmId(null);
                  setEditingPlot(null);
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSavePlot} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-secondary">Block / Plot Name</label>
                <input
                  required
                  type="text"
                  placeholder="e.g. Field A — Upper Slope"
                  value={plotForm.name}
                  onChange={(e) => setPlotForm({ ...plotForm, name: e.target.value })}
                  className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Tea Clone / Variety</label>
                  <select
                    value={plotForm.teaVariety}
                    onChange={(e) => setPlotForm({ ...plotForm, teaVariety: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {UGANDA_TEA_VARIETIES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Area (Acres)</label>
                  <input
                    required
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={plotForm.areaAcres}
                    onChange={(e) => setPlotForm({ ...plotForm, areaAcres: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">Current Stage</label>
                  <select
                    value={plotForm.growthStage}
                    onChange={(e) => setPlotForm({ ...plotForm, growthStage: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {TEA_GROWTH_STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-secondary">
                    Health Score (%) <span className="text-muted font-normal">Optional</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    placeholder="e.g. 85"
                    value={plotForm.healthScore}
                    onChange={(e) => setPlotForm({ ...plotForm, healthScore: e.target.value })}
                    className="w-full min-h-[44px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <Button type="submit" fullWidth disabled={submitting}>
                {submitting ? 'Saving...' : editingPlot ? 'Save Plot Changes' : 'Add Tea Plot'}
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
