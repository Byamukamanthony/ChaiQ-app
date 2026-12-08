import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

type FirestoreFields = Record<string, any>;

function decodeValue(value: any): any {
  if (!value || typeof value !== 'object') return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('referenceValue' in value) return value.referenceValue;
  if ('geoPointValue' in value) return value.geoPointValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
  return null;
}

function decodeFields(fields: FirestoreFields): Record<string, any> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));
}

function encodeValue(value: any): any {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeValue(item)])) } };
  return { stringValue: String(value) };
}

function documentUrl(collectionName: string, documentId: string): string {
  const project = encodeURIComponent(firebaseConfig.projectId);
  const database = encodeURIComponent(firebaseConfig.firestoreDatabaseId);
  return `https://firestore.googleapis.com/v1/projects/${project}/databases/${database}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(documentId)}`;
}

function authHeaders(idToken: string) {
  return { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };
}

/** Read using the caller's Firebase ID token so Firestore Security Rules remain in force. */
export async function getFirestoreDocument(collectionName: string, documentId: string, idToken: string): Promise<Record<string, any> | null> {
  const response = await fetch(documentUrl(collectionName, documentId), { headers: authHeaders(idToken) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore read failed with HTTP ${response.status}.`);
  const document = await response.json();
  return decodeFields(document.fields || {});
}

/** Patch only named fields, using the caller's token and the deployed Firestore rules. */
export async function patchFirestoreDocument(
  collectionName: string,
  documentId: string,
  fields: Record<string, any>,
  idToken: string,
  deleteFields: string[] = [],
): Promise<void> {
  const fieldNames = [...new Set([...Object.keys(fields), ...deleteFields])];
  if (!fieldNames.length) return;
  const url = new URL(documentUrl(collectionName, documentId));
  fieldNames.forEach((field) => url.searchParams.append('updateMask.fieldPaths', field));
  const encodedFields = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, encodeValue(value)]));
  const response = await fetch(url.toString(), {
    method: 'PATCH',
    headers: authHeaders(idToken),
    body: JSON.stringify({ fields: encodedFields }),
  });
  if (!response.ok) throw new Error(`Firestore update failed with HTTP ${response.status}.`);
}
