import {
  auth,
  storage,
  ref,
  uploadString,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from './firebase';

const BUCKET_DB_NAME = 'chaiq_media_bucket';
const BUCKET_DB_VERSION = 1;
const BUCKET_STORE = 'bucket_objects';

export interface BucketUploadResult {
  imageUrl?: string;
  storagePath?: string;
  imageDataUrl: string;
  storedIn: 'firebase-bucket' | 'local-bucket';
}

function openMediaBucketDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BUCKET_DB_NAME, BUCKET_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BUCKET_STORE)) {
        db.createObjectStore(BUCKET_STORE, { keyPath: 'path' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveToLocalBucket(path: string, dataUrl: string): Promise<void> {
  try {
    const idb = await openMediaBucketDb();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(BUCKET_STORE, 'readwrite');
      tx.objectStore(BUCKET_STORE).put({ path, dataUrl, savedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-blocking fallback
  }
}

export async function getFromLocalBucket(path?: string): Promise<string | null> {
  if (!path) return null;
  try {
    const idb = await openMediaBucketDb();
    return await new Promise<string | null>((resolve) => {
      const tx = idb.transaction(BUCKET_STORE, 'readonly');
      const req = tx.objectStore(BUCKET_STORE).get(path);
      req.onsuccess = () => resolve((req.result as { dataUrl?: string } | undefined)?.dataUrl || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteBucketObject(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  try {
    const idb = await openMediaBucketDb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(BUCKET_STORE, 'readwrite');
      tx.objectStore(BUCKET_STORE).delete(storagePath);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore local bucket cleanup failures
  }

  if (auth.currentUser) {
    try {
      await deleteObject(ref(storage, storagePath));
    } catch {
      // Ignore if object was only local or already deleted
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Storage upload timed out')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Saves a compressed tea leaf scan image into Firebase Cloud Storage bucket (`users/{uid}/observations/{id}.jpg`)
 * when authenticated and online, with an automatic IndexedDB local bucket fallback so scans always persist.
 */
export async function saveLeafScanToBucket(
  uid: string,
  scanId: string,
  dataUrl: string
): Promise<BucketUploadResult> {
  const safeId = scanId.replace(/[^a-zA-Z0-9_-]/g, '');
  const storagePath = `users/${uid}/observations/${safeId}.jpg`;

  await saveToLocalBucket(storagePath, dataUrl);

  if (auth.currentUser && uid !== 'guest-local' && navigator.onLine) {
    try {
      const storageRef = ref(storage, storagePath);
      await withTimeout(
        uploadString(storageRef, dataUrl, 'data_url', {
          contentType: 'image/jpeg',
          customMetadata: { uid, scanId: safeId },
        }),
        8000
      );
      const imageUrl = await withTimeout(getDownloadURL(storageRef), 5000);
      return {
        imageUrl,
        storagePath,
        imageDataUrl: dataUrl,
        storedIn: 'firebase-bucket',
      };
    } catch (err) {
      console.warn('Cloud Storage bucket upload skipped, keeping Firestore/local backup:', err);
    }
  }

  return {
    storagePath,
    imageDataUrl: dataUrl,
    storedIn: 'local-bucket',
  };
}

/**
 * Compresses and uploads a marketplace item photo into Firebase Storage bucket (`listings/{uid}/{itemId}.jpg`).
 */
export async function uploadMarketplaceListingPhoto(
  uid: string,
  itemId: string,
  file: File
): Promise<{ imageUrl: string; storagePath: string }> {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Selected photo is too large (max 15 MB).');
  }
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to read image file.'));
      el.src = bitmapUrl;
    });

    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((img.width || maxDim) * scale));
    canvas.height = Math.max(1, Math.round((img.height || maxDim) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.78)
    );
    if (!blob) throw new Error('Unable to encode image.');
    if (blob.size > 4.5 * 1024 * 1024) {
      throw new Error('Compressed photo still exceeds 4.5 MB limit.');
    }

    const safeId = itemId.replace(/[^a-zA-Z0-9_-]/g, '');
    const storagePath = `listings/${uid}/${safeId}.jpg`;
    const storageRef = ref(storage, storagePath);

    await withTimeout(
      uploadBytes(storageRef, blob, {
        contentType: 'image/jpeg',
        customMetadata: { uid, listingId: safeId },
      }),
      18000
    );
    const imageUrl = await withTimeout(getDownloadURL(storageRef), 8000);
    return { imageUrl, storagePath };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
