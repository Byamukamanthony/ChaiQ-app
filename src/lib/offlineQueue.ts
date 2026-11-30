const DB_NAME = 'chaiq_offline_db';
const DB_VERSION = 1;
const STORE_NAME = 'pending_observations';

export interface QueuedObservation {
  clientOfflineId: string;
  farmerId: string;
  farmerName: string;
  farmId?: string;
  farmName?: string;
  plotId?: string;
  plotName?: string;
  organisationId?: string;
  district?: string;
  notes?: string;
  imageBase64: string;
  imageDataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  queuedAt: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientOfflineId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function enqueueObservation(item: QueuedObservation): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listQueuedObservations(farmerId?: string): Promise<QueuedObservation[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result || []) as QueuedObservation[];
      resolve(farmerId ? items.filter((i) => i.farmerId === farmerId) : items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeQueuedObservation(clientOfflineId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(clientOfflineId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearQueuedObservations(farmerId?: string): Promise<void> {
  const items = await listQueuedObservations(farmerId);
  if (items.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    items.forEach((item) => store.delete(item.clientOfflineId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

