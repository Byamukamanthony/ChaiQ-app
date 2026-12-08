import {
  auth,
  db,
  collection,
  addDoc,
  Timestamp,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { syncNotionRecord } from './notionSync';
import { enqueueObservation, QueuedObservation } from './offlineQueue';
import { saveLeafScanToBucket } from './storageBucket';
import { saveLocalFollowUp, saveLocalObservation } from './localFarmStore';
import {
  CropObservation,
  FollowUpRecord,
  SeverityLevel,
  SupportedLanguage,
  UserProfile,
} from '../types/agritech';

export interface DiagnoseContext {
  profile: UserProfile;
  farmId?: string;
  farmName?: string;
  plotId?: string;
  plotName?: string;
  notes?: string;
  language?: SupportedLanguage;
}

export interface CompressedImagePayload {
  base64: string;
  dataUrl: string;
  mimeType: 'image/jpeg';
}

/**
 * Compresses an image file for low-bandwidth Uganda mobile networks (~80–160KB).
 */
export async function compressImageForUpload(file: File): Promise<CompressedImagePayload> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image file.'));
      el.src = bitmapUrl;
    });

    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing unavailable.');

    ctx.drawImage(img, 0, 0, width, height);
    let dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    if (dataUrl.length > 300000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.55);
    }
    if (dataUrl.length > 300000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.4);
    }
    const base64 = dataUrl.split(',')[1] || '';

    return {
      base64,
      dataUrl,
      mimeType: 'image/jpeg',
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export interface ServerDiagnosisResponse {
  diseaseName: string;
  isHealthy: boolean;
  affectedArea: string;
  cause: string;
  confidence: number;
  severity: SeverityLevel;
  recommendedAction: string;
  treatmentSteps: string[];
  followUpDays: number;
}

export async function analyzeAndSaveObservation(
  compressed: CompressedImagePayload,
  ctx: DiagnoseContext,
  clientOfflineId?: string
): Promise<{ queued: false; observation: CropObservation } | { queued: true; offlineItem: QueuedObservation }> {
  const offlineId = clientOfflineId || `obs_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (!navigator.onLine) {
    const offlineItem: QueuedObservation = {
      clientOfflineId: offlineId,
      farmerId: ctx.profile.uid,
      farmerName: ctx.profile.displayName,
      farmId: ctx.farmId,
      farmName: ctx.farmName,
      plotId: ctx.plotId,
      plotName: ctx.plotName,
      organisationId: ctx.profile.organisationId || undefined,
      district: ctx.profile.district || 'Kampala',
      notes: ctx.notes,
      imageBase64: compressed.base64,
      imageDataUrl: compressed.dataUrl,
      mimeType: compressed.mimeType,
      queuedAt: new Date().toISOString(),
    };
    await enqueueObservation(offlineItem);
    return { queued: true, offlineItem };
  }

  const currentUser = auth.currentUser;
  const idToken = currentUser ? await currentUser.getIdToken().catch(() => null) : null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }

  const resp = await fetch('/api/ai/diagnose', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      imageBase64: compressed.base64,
      mimeType: compressed.mimeType,
      district: ctx.profile.district || 'Kampala',
      farmName: ctx.farmName,
      plotName: ctx.plotName,
      notes: ctx.notes,
      language: ctx.language || ctx.profile.preferredLanguage || 'English',
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || `Diagnosis service returned HTTP ${resp.status}.`);
  }

  const aiResult = (await resp.json()) as ServerDiagnosisResponse;
  const followUpDays = Math.max(1, Math.min(60, Math.round(Number(aiResult.followUpDays) || 7)));
  const followUpDateObj = new Date();
  followUpDateObj.setDate(followUpDateObj.getDate() + followUpDays);
  const followUpDate = followUpDateObj.toISOString().split('T')[0];

  const safeDiseaseName = String(aiResult.diseaseName || 'Tea Observation').trim().slice(0, 120) || 'Tea Observation';
  const safeSeverity: SeverityLevel =
    aiResult.severity === 'High' || aiResult.severity === 'Medium' ? aiResult.severity : 'Low';
  const safeConfidence = Math.max(0, Math.min(100, Math.round(Number(aiResult.confidence) || 80)));
  const safeSteps = Array.isArray(aiResult.treatmentSteps)
    ? aiResult.treatmentSteps.map((s) => String(s || '').trim().slice(0, 260)).filter(Boolean).slice(0, 10)
    : [];
  const isHealthy = aiResult.isHealthy === true || safeDiseaseName.toLowerCase().includes('healthy');
  const initialStatus = isHealthy ? 'Resolved' : 'Open';

  // Persist photo to Cloud Storage bucket (if Google authenticated) + local IndexedDB media bucket
  const bucketRes = await saveLeafScanToBucket(
    currentUser?.uid || ctx.profile.uid || 'guest-local',
    offlineId,
    compressed.dataUrl
  );

  // Guest / unauthenticated mode saves persistently in local browser storage bucket
  if (!currentUser || ctx.profile.uid === 'guest-local') {
    const localObsId = `local-${offlineId}`;
    const localObservation: CropObservation = {
      id: localObsId,
      farmerId: ctx.profile.uid || 'guest-local',
      farmerName: ctx.profile.displayName || 'Tea Farmer',
      district: ctx.profile.district || 'Kampala',
      clientOfflineId: offlineId,
      diseaseName: safeDiseaseName,
      affectedArea: String(aiResult.affectedArea || 'Leaves').slice(0, 100),
      cause: String(aiResult.cause || 'Agronomic').slice(0, 100),
      confidence: safeConfidence,
      severity: safeSeverity,
      recommendedAction: String(aiResult.recommendedAction || '').slice(0, 600),
      treatmentSteps: safeSteps,
      imageDataUrl: compressed.dataUrl.slice(0, 340000),
      storagePath: bucketRes.storagePath,
      status: initialStatus,
      followUpDate,
      createdAt: new Date().toISOString(),
      ...(ctx.farmId ? { farmId: ctx.farmId } : {}),
      ...(ctx.farmName ? { farmName: ctx.farmName } : {}),
      ...(ctx.plotId ? { plotId: ctx.plotId } : {}),
      ...(ctx.plotName ? { plotName: ctx.plotName } : {}),
      ...(ctx.notes ? { notes: ctx.notes.slice(0, 1000) } : {}),
    };
    saveLocalObservation(localObservation);

    if (!isHealthy) {
      const localFollowUp: FollowUpRecord = {
        id: `local-fu-${Date.now()}`,
        observationId: localObsId,
        farmerId: ctx.profile.uid || 'guest-local',
        farmerName: ctx.profile.displayName || 'Tea Farmer',
        diseaseName: safeDiseaseName,
        dueDate: followUpDate,
        outcome: 'Pending',
        notes: String(aiResult.recommendedAction || '').slice(0, 1000),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      saveLocalFollowUp(localFollowUp);
    }

    return { queued: false, observation: localObservation };
  }

  // Signed-in Firebase user: store Bucket URL (with lightweight inline preview only if bucket upload failed)
  const observationPayload: Record<string, any> = {
    farmerId: currentUser.uid,
    farmerName: (ctx.profile.displayName || 'Tea Farmer').slice(0, 100),
    district: (ctx.profile.district || 'Kampala').slice(0, 80),
    clientOfflineId: offlineId,
    diseaseName: safeDiseaseName,
    affectedArea: String(aiResult.affectedArea || 'Leaves').slice(0, 100),
    cause: String(aiResult.cause || 'Unknown').slice(0, 100),
    confidence: safeConfidence,
    severity: safeSeverity,
    recommendedAction: String(aiResult.recommendedAction || '').slice(0, 600),
    treatmentSteps: safeSteps,
    status: initialStatus,
    followUpDate,
    createdAt: Timestamp.now(),
  };

  if (bucketRes.imageUrl) {
    observationPayload.imageUrl = bucketRes.imageUrl.slice(0, 1000);
    if (bucketRes.storagePath) observationPayload.storagePath = bucketRes.storagePath.slice(0, 300);
  } else {
    observationPayload.imageDataUrl = compressed.dataUrl.slice(0, 340000);
    if (bucketRes.storagePath) observationPayload.storagePath = bucketRes.storagePath.slice(0, 300);
  }

  if (ctx.farmId) observationPayload.farmId = ctx.farmId;
  if (ctx.farmName) observationPayload.farmName = ctx.farmName.slice(0, 120);
  if (ctx.plotId) observationPayload.plotId = ctx.plotId;
  if (ctx.plotName) observationPayload.plotName = ctx.plotName.slice(0, 100);
  if (ctx.profile.organisationId) observationPayload.organisationId = ctx.profile.organisationId;
  if (ctx.notes) observationPayload.notes = ctx.notes.slice(0, 1000);

  let obsRefId = '';
  try {
    const obsRef = await addDoc(collection(db, 'observations'), observationPayload);
    obsRefId = obsRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'observations');
  }

  if (!isHealthy) {
    const followUpPayload: Record<string, any> = {
      observationId: obsRefId,
      farmerId: currentUser.uid,
      farmerName: (ctx.profile.displayName || 'Tea Farmer').slice(0, 100),
      diseaseName: safeDiseaseName,
      dueDate: followUpDate,
      outcome: 'Pending',
      notes: String(aiResult.recommendedAction || '').slice(0, 1000),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    if (ctx.profile.organisationId) {
      followUpPayload.organisationId = ctx.profile.organisationId;
    }
    try {
      const followUpRef = await addDoc(collection(db, 'followUps'), followUpPayload);
      void syncNotionRecord('followUp', followUpRef.id);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'followUps');
    }
  }

  if (!isHealthy && ctx.profile.organisationId && (safeSeverity === 'High' || safeSeverity === 'Medium')) {
    const casePayload: Record<string, any> = {
      observationId: obsRefId,
      organisationId: ctx.profile.organisationId,
      farmerId: currentUser.uid,
      farmerName: (ctx.profile.displayName || 'Tea Farmer').slice(0, 100),
      district: (ctx.profile.district || 'Kampala').slice(0, 80),
      diseaseName: safeDiseaseName,
      severity: safeSeverity,
      status: 'Open',
      agronomicNotes: String(aiResult.recommendedAction || '').slice(0, 1500),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    if (ctx.farmId) casePayload.farmId = ctx.farmId;
    if (ctx.farmName) casePayload.farmName = ctx.farmName.slice(0, 120);
    try {
      const caseRef = await addDoc(collection(db, 'cases'), casePayload);
      void syncNotionRecord('case', caseRef.id);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'cases');
    }
  }

  return {
    queued: false,
    observation: {
      id: obsRefId,
      ...(observationPayload as Omit<CropObservation, 'id'>),
    },
  };
}

export async function requestTtsAudio(text: string, language: string): Promise<{ audioBase64: string; mimeType: string }> {
  const currentUser = auth.currentUser;
  const idToken = currentUser ? await currentUser.getIdToken().catch(() => null) : null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }

  const resp = await fetch('/api/ai/tts', {
    method: 'POST',
    headers,
    body: JSON.stringify({ text, language }),
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || 'Audio generation failed.');
  }

  return resp.json();
}
