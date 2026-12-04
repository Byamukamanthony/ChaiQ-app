import {
  addDoc,
  collection,
  db,
  handleFirestoreError,
  OperationType,
  Timestamp,
} from './firebase';
import {
  getAllLocalPlots,
  getLocalEnvironmentalReadings,
  getLocalFarms,
  getLocalFollowUps,
  getLocalObservations,
} from './localFarmStore';
import { getFromLocalBucket, saveLeafScanToBucket } from './storageBucket';
import { UserProfile } from '../types/agritech';

const MIGRATION_KEY_PREFIX = 'chaiq.guest.migratedMap.v1.';

interface MigrationMap {
  farms: Record<string, string>;
  plots: Record<string, string>;
  observations: Record<string, string>;
  followUps: Record<string, string>;
  readings: Record<string, boolean>;
}

function loadMigrationMap(uid: string): MigrationMap {
  try {
    const raw = localStorage.getItem(`${MIGRATION_KEY_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MigrationMap>;
      return {
        farms: parsed.farms || {},
        plots: parsed.plots || {},
        observations: parsed.observations || {},
        followUps: parsed.followUps || {},
        readings: parsed.readings || {},
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return { farms: {}, plots: {}, observations: {}, followUps: {}, readings: {} };
}

function saveMigrationMap(uid: string, map: MigrationMap): void {
  try {
    localStorage.setItem(`${MIGRATION_KEY_PREFIX}${uid}`, JSON.stringify(map));
  } catch {
    // Ignore storage write errors
  }
}

function toTimestamp(value: unknown): Timestamp {
  if (value && typeof (value as any).toDate === 'function') {
    return value as Timestamp;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const dt = new Date(value);
    if (!Number.isNaN(dt.getTime())) {
      return Timestamp.fromDate(dt);
    }
  }
  return Timestamp.now();
}

/**
 * Idempotently syncs any farms, plots, environmental readings, leaf scans, and follow-ups
 * recorded while browsing in guest-local mode into the user's Firestore + Cloud Storage account.
 */
export async function migrateGuestDataToFirestore(profile: UserProfile): Promise<number> {
  if (!profile.uid || profile.uid === 'guest-local' || !navigator.onLine) return 0;

  const localFarms = getLocalFarms();
  const localPlotsByFarm = getAllLocalPlots();
  const localObservations = getLocalObservations();
  const localFollowUps = getLocalFollowUps();

  if (
    localFarms.length === 0 &&
    localObservations.length === 0 &&
    localFollowUps.length === 0
  ) {
    return 0;
  }

  const map = loadMigrationMap(profile.uid);
  let migratedCount = 0;

  // 1. Migrate Farms + child Plots + child Environmental Readings
  for (const farm of localFarms) {
    let remoteFarmId = map.farms[farm.id];
    if (!remoteFarmId) {
      const farmPayload: Record<string, any> = {
        farmerId: profile.uid,
        farmerName: (farm.farmerName || profile.displayName || 'Tea Farmer').slice(0, 100),
        name: (farm.name || 'Tea Farm').slice(0, 120),
        district: (farm.district || profile.district || 'Kampala').slice(0, 80),
        acreage: typeof farm.acreage === 'number' && farm.acreage > 0 ? farm.acreage : 1,
        createdAt: toTimestamp(farm.createdAt),
        updatedAt: Timestamp.now(),
      };
      if (profile.organisationId) farmPayload.organisationId = profile.organisationId;
      if (farm.subCounty) farmPayload.subCounty = farm.subCounty.slice(0, 80);
      if (farm.parish) farmPayload.parish = farm.parish.slice(0, 80);
      if (typeof farm.elevationMeters === 'number') farmPayload.elevationMeters = farm.elevationMeters;
      if (typeof farm.soilMoisture === 'number') farmPayload.soilMoisture = farm.soilMoisture;
      if (typeof farm.soilPh === 'number') farmPayload.soilPh = farm.soilPh;
      if (typeof farm.airTempC === 'number') farmPayload.airTempC = farm.airTempC;
      if (typeof farm.soilTempC === 'number') farmPayload.soilTempC = farm.soilTempC;
      if (typeof farm.humidityPct === 'number') farmPayload.humidityPct = farm.humidityPct;
      if (typeof farm.rainfallMm === 'number') farmPayload.rainfallMm = farm.rainfallMm;
      if (farm.nitrogenLevel) farmPayload.nitrogenLevel = farm.nitrogenLevel;
      if (typeof farm.healthScore === 'number') farmPayload.healthScore = farm.healthScore;

      try {
        const ref = await addDoc(collection(db, 'farms'), farmPayload);
        remoteFarmId = ref.id;
        map.farms[farm.id] = remoteFarmId;
        migratedCount += 1;
        saveMigrationMap(profile.uid, map);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'farms');
      }
    }

    const childPlots = localPlotsByFarm[farm.id] || [];
    for (const plot of childPlots) {
      if (map.plots[plot.id]) continue;
      const plotPayload: Record<string, any> = {
        farmId: remoteFarmId,
        farmerId: profile.uid,
        name: (plot.name || 'Tea Block').slice(0, 100),
        teaVariety: (plot.teaVariety || 'TRFK 303/577').slice(0, 80),
        areaAcres: typeof plot.areaAcres === 'number' && plot.areaAcres > 0 ? plot.areaAcres : 0.5,
        createdAt: toTimestamp(plot.createdAt),
      };
      if (profile.organisationId) plotPayload.organisationId = profile.organisationId;
      if (plot.growthStage) plotPayload.growthStage = plot.growthStage.slice(0, 80);
      if (typeof plot.healthScore === 'number') plotPayload.healthScore = plot.healthScore;

      try {
        const plotRef = await addDoc(collection(db, `farms/${remoteFarmId}/plots`), plotPayload);
        map.plots[plot.id] = plotRef.id;
        migratedCount += 1;
        saveMigrationMap(profile.uid, map);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `farms/${remoteFarmId}/plots`);
      }
    }

    const readings = getLocalEnvironmentalReadings(farm.id) as Array<Record<string, any>>;
    for (const r of readings) {
      const rKey = `${farm.id}:${r.id || r.createdAt}`;
      if (map.readings[rKey]) continue;
      if (
        typeof r.soilMoisture !== 'number' ||
        typeof r.soilPh !== 'number' ||
        typeof r.healthScore !== 'number' ||
        !r.nitrogenLevel
      ) {
        continue;
      }
      const readingPayload: Record<string, any> = {
        farmId: remoteFarmId,
        farmerId: profile.uid,
        farmerName: (profile.displayName || 'Tea Farmer').slice(0, 100),
        recordedBy: profile.uid,
        source: r.source === 'device' ? 'device' : 'manual',
        soilMoisture: r.soilMoisture,
        soilPh: r.soilPh,
        nitrogenLevel: r.nitrogenLevel,
        healthScore: r.healthScore,
        createdAt: toTimestamp(r.createdAt),
      };
      if (profile.organisationId) readingPayload.organisationId = profile.organisationId;
      if (typeof r.airTempC === 'number') readingPayload.airTempC = r.airTempC;
      if (typeof r.soilTempC === 'number') readingPayload.soilTempC = r.soilTempC;
      if (typeof r.humidityPct === 'number') readingPayload.humidityPct = r.humidityPct;
      if (typeof r.rainfallMm === 'number') readingPayload.rainfallMm = r.rainfallMm;

      try {
        await addDoc(collection(db, `farms/${remoteFarmId}/environmentalReadings`), readingPayload);
        map.readings[rKey] = true;
        saveMigrationMap(profile.uid, map);
      } catch (err) {
        console.warn('Skipped local environmental reading sync:', err);
      }
    }
  }

  // 2. Migrate Observations (uploading local bucket photos to Firebase Storage)
  for (const obs of localObservations) {
    if (map.observations[obs.id]) continue;
    const remoteFarmId = obs.farmId ? map.farms[obs.farmId] : undefined;
    const remotePlotId = obs.plotId ? map.plots[obs.plotId] : undefined;

    const rawDataUrl =
      obs.imageDataUrl || (await getFromLocalBucket(obs.storagePath)) || undefined;

    let imageUrl = obs.imageUrl;
    let storagePath = obs.storagePath;
    if (!imageUrl && rawDataUrl) {
      const bucketRes = await saveLeafScanToBucket(
        profile.uid,
        obs.clientOfflineId || obs.id,
        rawDataUrl
      );
      imageUrl = bucketRes.imageUrl;
      storagePath = bucketRes.storagePath;
    }

    const obsPayload: Record<string, any> = {
      farmerId: profile.uid,
      farmerName: (profile.displayName || obs.farmerName || 'Tea Farmer').slice(0, 100),
      district: (obs.district || profile.district || 'Kampala').slice(0, 80),
      clientOfflineId: (obs.clientOfflineId || obs.id).slice(0, 128),
      diseaseName: (obs.diseaseName || 'Tea Observation').slice(0, 120),
      affectedArea: (obs.affectedArea || 'Leaves').slice(0, 100),
      cause: (obs.cause || 'Agronomic').slice(0, 100),
      confidence: Math.max(0, Math.min(100, Math.round(Number(obs.confidence) || 80))),
      severity: obs.severity === 'High' || obs.severity === 'Medium' ? obs.severity : 'Low',
      recommendedAction: (obs.recommendedAction || '').slice(0, 600),
      treatmentSteps: Array.isArray(obs.treatmentSteps)
        ? obs.treatmentSteps.slice(0, 10).map((s) => String(s).slice(0, 260))
        : [],
      status: obs.status || 'Open',
      createdAt: toTimestamp(obs.createdAt),
    };
    if (obs.followUpDate) obsPayload.followUpDate = String(obs.followUpDate).slice(0, 40);
    if (obs.notes) obsPayload.notes = obs.notes.slice(0, 1000);
    if (remoteFarmId) obsPayload.farmId = remoteFarmId;
    if (obs.farmName) obsPayload.farmName = obs.farmName.slice(0, 120);
    if (remotePlotId) obsPayload.plotId = remotePlotId;
    if (obs.plotName) obsPayload.plotName = obs.plotName.slice(0, 100);
    if (profile.organisationId) obsPayload.organisationId = profile.organisationId;
    if (imageUrl) obsPayload.imageUrl = imageUrl.slice(0, 1000);
    else if (rawDataUrl) obsPayload.imageDataUrl = rawDataUrl.slice(0, 340000);
    if (storagePath) obsPayload.storagePath = storagePath.slice(0, 300);

    try {
      const obsRef = await addDoc(collection(db, 'observations'), obsPayload);
      map.observations[obs.id] = obsRef.id;
      migratedCount += 1;
      saveMigrationMap(profile.uid, map);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'observations');
    }
  }

  // 3. Migrate Follow-ups mapped to remote observation IDs
  for (const fu of localFollowUps) {
    if (map.followUps[fu.id]) continue;
    const remoteObsId = map.observations[fu.observationId];
    if (!remoteObsId) continue;

    const fuPayload: Record<string, any> = {
      observationId: remoteObsId,
      farmerId: profile.uid,
      farmerName: (profile.displayName || fu.farmerName || 'Tea Farmer').slice(0, 100),
      diseaseName: (fu.diseaseName || 'Observation Check').slice(0, 120),
      dueDate: String(fu.dueDate || new Date().toISOString().split('T')[0]).slice(0, 40),
      outcome: fu.outcome || 'Pending',
      notes: (fu.notes || '').slice(0, 1000),
      createdAt: toTimestamp(fu.createdAt),
      updatedAt: Timestamp.now(),
    };
    if (profile.organisationId) fuPayload.organisationId = profile.organisationId;

    try {
      const fuRef = await addDoc(collection(db, 'followUps'), fuPayload);
      map.followUps[fu.id] = fuRef.id;
      migratedCount += 1;
      saveMigrationMap(profile.uid, map);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'followUps');
    }
  }

  return migratedCount;
}
