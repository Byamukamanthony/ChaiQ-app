import {
  auth,
  db,
  collection,
  addDoc,
  Timestamp,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { enqueueObservation, QueuedObservation } from './offlineQueue';
import { CropObservation, SeverityLevel, UserProfile } from '../types/agritech';

export interface DiagnoseContext {
  profile: UserProfile;
  farmId?: string;
  farmName?: string;
  plotId?: string;
  plotName?: string;
  notes?: string;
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
    if (dataUrl.length > 330000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.55);
    }
    if (dataUrl.length > 330000) {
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
      district: ctx.profile.district || 'Kabarole',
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
  if (!currentUser) {
    throw new Error('You must be signed in to submit a crop observation.');
  }
  const idToken = await currentUser.getIdToken();

  const resp = await fetch('/api/ai/diagnose', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      imageBase64: compressed.base64,
      mimeType: compressed.mimeType,
      district: ctx.profile.district || 'Kabarole',
      farmName: ctx.farmName,
      plotName: ctx.plotName,
      notes: ctx.notes,
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || 'Diagnosis service returned an error.');
  }

  const aiResult = (await resp.json()) as ServerDiagnosisResponse;
  const followUpDateObj = new Date();
  followUpDateObj.setDate(followUpDateObj.getDate() + (aiResult.followUpDays || 7));
  const followUpDate = followUpDateObj.toISOString().split('T')[0];

  const safeDiseaseName = aiResult.diseaseName || 'Tea Observation';
  const isHealthy = safeDiseaseName.toLowerCase().includes('healthy');
  const initialStatus = isHealthy ? 'Resolved' : 'Open';

  const observationPayload: Record<string, any> = {
    farmerId: ctx.profile.uid,
    farmerName: ctx.profile.displayName || 'Tea Farmer',
    district: ctx.profile.district || 'Kabarole',
    clientOfflineId: offlineId,
    diseaseName: safeDiseaseName,
    affectedArea: aiResult.affectedArea || 'Leaves',
    cause: aiResult.cause || 'Unknown',
    confidence: Math.round(aiResult.confidence ?? 80),
    severity: aiResult.severity || 'Low',
    recommendedAction: aiResult.recommendedAction || '',
    treatmentSteps: aiResult.treatmentSteps?.slice(0, 10) || [],
    imageDataUrl: compressed.dataUrl.slice(0, 340000),
    status: initialStatus,
    followUpDate,
    createdAt: Timestamp.now(),
  };

  if (ctx.farmId) observationPayload.farmId = ctx.farmId;
  if (ctx.farmName) observationPayload.farmName = ctx.farmName;
  if (ctx.plotId) observationPayload.plotId = ctx.plotId;
  if (ctx.plotName) observationPayload.plotName = ctx.plotName;
  if (ctx.profile.organisationId) observationPayload.organisationId = ctx.profile.organisationId;
  if (ctx.notes) observationPayload.notes = ctx.notes;

  try {
    const obsRef = await addDoc(collection(db, 'observations'), observationPayload);

    // Schedule follow-up automatically for non-healthy findings
    if (!isHealthy) {
      const followUpPayload: Record<string, any> = {
        observationId: obsRef.id,
        farmerId: ctx.profile.uid,
        farmerName: ctx.profile.displayName,
        diseaseName: aiResult.diseaseName,
        dueDate: followUpDate,
        outcome: 'Pending',
        notes: aiResult.recommendedAction || '',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      };
      if (ctx.profile.organisationId) {
        followUpPayload.organisationId = ctx.profile.organisationId;
      }
      await addDoc(collection(db, 'followUps'), followUpPayload);
    }

    // Auto-open an organisation case if farmer is affiliated & severity is Medium/High
    if (!isHealthy && ctx.profile.organisationId && (aiResult.severity === 'High' || aiResult.severity === 'Medium')) {
      const casePayload: Record<string, any> = {
        observationId: obsRef.id,
        organisationId: ctx.profile.organisationId,
        farmerId: ctx.profile.uid,
        farmerName: ctx.profile.displayName,
        district: ctx.profile.district || 'Kabarole',
        diseaseName: aiResult.diseaseName,
        severity: aiResult.severity,
        status: 'Open',
        agronomicNotes: aiResult.recommendedAction || '',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      };
      if (ctx.farmId) casePayload.farmId = ctx.farmId;
      if (ctx.farmName) casePayload.farmName = ctx.farmName;
      await addDoc(collection(db, 'cases'), casePayload);
    }

    return {
      queued: false,
      observation: {
        id: obsRef.id,
        ...(observationPayload as Omit<CropObservation, 'id'>),
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'observations');
  }
}

export async function requestTtsAudio(text: string, language: string): Promise<{ audioBase64: string; mimeType: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required for voice guidance.');
  const idToken = await currentUser.getIdToken();

  const resp = await fetch('/api/ai/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ text, language }),
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || 'Audio generation failed.');
  }

  return resp.json();
}
