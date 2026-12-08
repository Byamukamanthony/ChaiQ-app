import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { dateProperty, notionDatabaseId, richText, titleProperty, toIsoDate, upsertNotionPage } from '../_lib/notion';

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (code: number) => Res; setHeader: (name: string, value: string) => void; json: (body: unknown) => void };

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const requestSchema = z.object({
  recordType: z.enum(['case', 'followUp', 'fieldVisit']),
  recordId: z.string().min(1).max(160),
});

function bearerToken(req: Req): string {
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === 'string' && value.startsWith('Bearer ') ? value.slice(7) : '';
}

function shortRef(value: unknown): string {
  const raw = String(value || '');
  return raw ? raw.slice(0, 8).toUpperCase() : 'UNKNOWN';
}

function safeStatus(value: unknown, allowed: string[], fallback: string): string {
  return allowed.includes(String(value || '')) ? String(value) : fallback;
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A valid record type and record ID are required.' });

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  let uid = '';
  try {
    uid = (await adminAuth.verifyIdToken(token)).uid;
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }

  if (!process.env.NOTION_API_KEY) return res.status(503).json({ error: 'Notion integration is not configured yet.' });

  const { recordType, recordId } = parsed.data;
  const actorSnap = await db.collection('users').doc(uid).get();
  if (!actorSnap.exists) return res.status(403).json({ error: 'A ChaiQ user profile is required.' });
  const actor = actorSnap.data() || {};

  const collectionName = recordType === 'case' ? 'cases' : recordType === 'followUp' ? 'followUps' : 'fieldVisits';
  const recordRef = db.collection(collectionName).doc(recordId);
  const recordSnap = await recordRef.get();
  if (!recordSnap.exists) return res.status(404).json({ error: 'ChaiQ record not found.' });
  const record = recordSnap.data() || {};

  const actorRole = String(actor.role || 'farmer');
  const ownsRecord = record.farmerId === uid || record.officerId === uid;
  const sameOrganisation = Boolean(actor.organisationId && record.organisationId && actor.organisationId === record.organisationId);
  const authorised = ownsRecord || sameOrganisation && ['field_officer', 'org_admin'].includes(actorRole) || actorRole === 'super_admin';
  if (!authorised) return res.status(403).json({ error: 'You are not authorised to synchronise this record.' });

  try {
    const now = new Date().toISOString();
    let page: { id: string; url: string; last_edited_time?: string };

    if (recordType === 'case') {
      const databaseId = process.env.NOTION_CASES_DATABASE_ID;
      if (!databaseId) return res.status(503).json({ error: 'NOTION_CASES_DATABASE_ID is not configured.' });
      const observationSnap = record.observationId
        ? await db.collection('observations').doc(String(record.observationId)).get()
        : null;
      const observation = observationSnap?.data() || {};
      const disease = String(record.diseaseName || observation.diseaseName || 'Crop-health report').slice(0, 120);
      const assessment = [
        observation.cause ? `Likely cause: ${observation.cause}` : '',
        observation.recommendedAction ? `Suggested next step: ${observation.recommendedAction}` : '',
        Array.isArray(observation.treatmentSteps) ? observation.treatmentSteps.slice(0, 5).join('; ') : '',
      ].filter(Boolean).join('\n').slice(0, 1800);
      const symptoms = [observation.notes, observation.affectedArea ? `Affected area: ${observation.affectedArea}` : ''].filter(Boolean).join('\n');
      page = await upsertNotionPage(databaseId, 'ChaiQ Case ID', recordId, {
        Name: titleProperty(`${disease} — ${record.district || 'Uganda'} — ${shortRef(recordId)}`),
        'ChaiQ Case ID': richText(recordId, 100),
        'Farmer Reference': richText(`Farmer ${shortRef(record.farmerId)}`, 100),
        'Farm Reference': richText(record.farmId ? `Farm ${shortRef(record.farmId)}` : '', 100),
        District: richText(record.district || '', 100),
        Crop: { select: { name: 'Tea' } },
        'Reported Symptoms': richText(symptoms || disease),
        'AI Assessment': richText(assessment || disease),
        Confidence: { number: Number.isFinite(Number(observation.confidence)) ? Math.max(0, Math.min(100, Number(observation.confidence))) : null },
        Severity: { select: { name: safeStatus(record.severity, ['Low', 'Medium', 'High'], 'Medium') } },
        Status: { status: { name: safeStatus(record.status, ['Open', 'Assigned', 'Monitoring', 'Resolved', 'Escalated'], 'Open') } },
        'Submitted At': dateProperty(toIsoDate(record.createdAt) || now),
        'Last Synced At': dateProperty(now),
        'Assigned Officer': richText(record.assignedOfficerName || '', 100),
        'Extension Notes': richText(record.agronomicNotes || '', 1800),
        'Last Reviewed': dateProperty(record.updatedAt ? toIsoDate(record.updatedAt) : null),
        'ChaiQ Record URL': { url: 'https://chaiq-app.vercel.app' },
      });
    } else {
      const databaseId = process.env.NOTION_FOLLOWUPS_DATABASE_ID;
      if (!databaseId) return res.status(503).json({ error: 'NOTION_FOLLOWUPS_DATABASE_ID is not configured.' });
      const isVisit = recordType === 'fieldVisit';
      const followUpId = isVisit ? `visit-${recordId}` : recordId;
      const linkedCase = record.caseId || record.observationId || '';
      const dueDate = isVisit ? record.visitDate : record.dueDate;
      const status = isVisit ? (record.followUpRequired ? 'In Progress' : 'Completed') : (record.outcome === 'Resolved' ? 'Completed' : 'In Progress');
      page = await upsertNotionPage(databaseId, 'Follow-up ID', followUpId, {
        Name: titleProperty(isVisit
          ? `Field visit — ${record.farmName || 'Farm'} — ${dueDate || shortRef(recordId)}`
          : `Follow-up — ${record.diseaseName || 'Crop health'} — ${shortRef(recordId)}`),
        'Follow-up ID': richText(followUpId, 100),
        'ChaiQ Case ID': richText(linkedCase ? String(linkedCase) : '', 100),
        'Farmer Reference': richText(`Farmer ${shortRef(record.farmerId)}`, 100),
        'Assigned Officer': richText(record.officerName || record.assignedOfficerName || '', 100),
        'Due Date': dateProperty(dueDate ? toIsoDate(dueDate) || String(dueDate) : null),
        Findings: richText(record.findings || record.notes || '', 1800),
        Recommendations: richText(record.recommendations || record.notes || '', 1800),
        Outcome: { select: { name: safeStatus(record.outcome, ['Pending', 'Improving', 'Resolved', 'Worsened', 'Escalated'], 'Pending') } },
        Status: { status: { name: safeStatus(status, ['Open', 'In Progress', 'Completed'], 'Open') } },
        'Last Synced At': dateProperty(now),
      });
    }

    await recordRef.set({
      notionPageId: page.id,
      notionPageUrl: page.url,
      notionPageLastEditedAt: page.last_edited_time || now,
      notionSyncStatus: 'synced',
      notionSyncedAt: FieldValue.serverTimestamp(),
      notionSyncError: FieldValue.delete(),
    }, { merge: true });

    return res.status(200).json({ ok: true, recordType, notionPageId: page.id, notionPageUrl: page.url });
  } catch (error: any) {
    console.error('[ChaiQ Notion sync]', error?.message || error);
    await recordRef.set({
      notionSyncStatus: 'failed',
      notionSyncError: String(error?.message || 'Notion synchronization failed.').slice(0, 300),
      notionSyncAttemptedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => {});
    return res.status(502).json({ error: 'The ChaiQ record was saved, but Notion synchronization failed. It can be retried.' });
  }
}
