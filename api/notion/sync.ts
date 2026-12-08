import { createHash } from 'node:crypto';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { getFirestoreDocument, patchFirestoreDocument } from '../_lib/firestoreRest';
import { dateProperty, richText, titleProperty, toIsoDate, upsertNotionPage } from '../_lib/notion';

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (code: number) => Res; setHeader: (name: string, value: string) => void; json: (body: unknown) => void };

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);
const requestSchema = z.object({
  recordType: z.enum(['case', 'followUp', 'fieldVisit']),
  recordId: z.string().min(1).max(160),
});

function bearerToken(req: Req): string {
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === 'string' && value.startsWith('Bearer ') ? value.slice(7) : '';
}

function privateReference(value: unknown, prefix: string): string {
  const raw = String(value || '');
  if (!raw) return prefix + '-UNKNOWN';
  return prefix + '-' + createHash('sha256').update(raw).digest('hex').slice(0, 8).toUpperCase();
}

function safeStatus(value: unknown, allowed: string[], fallback: string): string {
  return allowed.includes(String(value || '')) ? String(value) : fallback;
}

function redactContactDetails(value: unknown, maxLength = 1800): string {
  return String(value ?? '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email hidden]')
    .replace(/(?:\+?256|0)\s?\d(?:[\s()-]*\d){8,9}/g, '[phone hidden]')
    .slice(0, maxLength);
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
  const actor = await getFirestoreDocument('users', uid, token);
  if (!actor) return res.status(403).json({ error: 'A ChaiQ user profile is required.' });

  const collectionName = recordType === 'case' ? 'cases' : recordType === 'followUp' ? 'followUps' : 'fieldVisits';
  const record = await getFirestoreDocument(collectionName, recordId, token);
  if (!record) return res.status(404).json({ error: 'ChaiQ record not found or access is not permitted.' });

  const actorRole = String(actor.role || 'farmer');
  const ownsRecord = record.farmerId === uid || record.officerId === uid;
  const sameOrganisation = Boolean(actor.organisationId && record.organisationId && actor.organisationId === record.organisationId);
  const authorised = ownsRecord || sameOrganisation && ['field_officer', 'org_admin'].includes(actorRole) || actorRole === 'super_admin';
  if (!authorised) return res.status(403).json({ error: 'You are not authorised to synchronise this record.' });

  try {
    const now = new Date().toISOString();
    let page: { id: string; url: string; last_edited_time?: string };

    if (recordType === 'case') {
      const dataSourceId = process.env.NOTION_CASES_DATA_SOURCE_ID;
      if (!dataSourceId) return res.status(503).json({ error: 'NOTION_CASES_DATA_SOURCE_ID is not configured.' });
      const observation = record.observationId
        ? await getFirestoreDocument('observations', String(record.observationId), token) || {}
        : {};
      const disease = redactContactDetails(record.diseaseName || observation.diseaseName || 'Crop-health report', 120);
      const assessment = [
        observation.cause ? `Likely cause: ${redactContactDetails(observation.cause, 300)}` : '',
        observation.recommendedAction ? `Suggested next step: ${redactContactDetails(observation.recommendedAction, 600)}` : '',
        Array.isArray(observation.treatmentSteps) ? observation.treatmentSteps.slice(0, 5).map((step: unknown) => redactContactDetails(step, 250)).join('; ') : '',
      ].filter(Boolean).join('\n').slice(0, 1800);
      const symptoms = [
        observation.affectedArea ? `Affected area: ${redactContactDetails(observation.affectedArea, 100)}` : '',
        disease,
      ].filter(Boolean).join('\n');
      page = await upsertNotionPage(dataSourceId, 'ChaiQ Case ID', recordId, {
        Name: titleProperty(`${disease} — ${record.district || 'Uganda'} — ${privateReference(recordId, 'CASE')}`),
        'ChaiQ Case ID': richText(recordId, 100),
        'Farmer Reference': richText(privateReference(record.farmerId, 'FARMER'), 100),
        'Farm Reference': richText(privateReference(record.farmId, 'FARM'), 100),
        District: richText(redactContactDetails(record.district || '', 80), 100),
        Crop: { select: { name: 'Tea' } },
        'Reported Symptoms': richText(symptoms || disease),
        'AI Assessment': richText(assessment || disease),
        Confidence: { number: Number.isFinite(Number(observation.confidence)) ? Math.max(0, Math.min(100, Number(observation.confidence))) : null },
        Severity: { select: { name: safeStatus(record.severity, ['Low', 'Medium', 'High'], 'Medium') } },
        Status: { status: { name: safeStatus(record.status, ['Open', 'Assigned', 'Monitoring', 'Resolved', 'Escalated'], 'Open') } },
        'Submitted At': dateProperty(toIsoDate(record.createdAt) || now),
        'Last Synced At': dateProperty(now),
        'Assigned Officer': richText(redactContactDetails(record.assignedOfficerName || '', 100), 100),
        'Extension Notes': richText(redactContactDetails(record.agronomicNotes || '', 1800), 1800),
        'Last Reviewed': dateProperty(record.updatedAt ? toIsoDate(record.updatedAt) : null),
        'ChaiQ Record URL': { url: 'https://chaiq-app.vercel.app' },
      });
    } else {
      const dataSourceId = process.env.NOTION_FOLLOWUPS_DATA_SOURCE_ID;
      if (!dataSourceId) return res.status(503).json({ error: 'NOTION_FOLLOWUPS_DATA_SOURCE_ID is not configured.' });
      const isVisit = recordType === 'fieldVisit';
      const followUpId = isVisit ? `visit-${recordId}` : recordId;
      const dueDate = isVisit ? record.visitDate : record.dueDate;
      const status = isVisit ? (record.followUpRequired ? 'In Progress' : 'Completed') : (record.outcome === 'Resolved' ? 'Completed' : 'In Progress');
      page = await upsertNotionPage(dataSourceId, 'Follow-up ID', followUpId, {
        Name: titleProperty(isVisit
          ? `Field visit — ${dueDate || privateReference(recordId, 'VISIT')}`
          : `Follow-up — ${redactContactDetails(record.diseaseName || 'Crop health', 100)} — ${privateReference(recordId, 'FOLLOWUP')}`),
        'Follow-up ID': richText(followUpId, 100),
        'ChaiQ Case ID': richText(record.caseId ? String(record.caseId) : '', 100),
        'ChaiQ Observation ID': richText(record.observationId ? String(record.observationId) : '', 100),
        'Farmer Reference': richText(privateReference(record.farmerId, 'FARMER'), 100),
        'Assigned Officer': richText(redactContactDetails(record.officerName || record.assignedOfficerName || '', 100), 100),
        'Due Date': dateProperty(dueDate ? toIsoDate(dueDate) || String(dueDate) : null),
        Findings: richText(redactContactDetails(record.findings || record.notes || '', 1800), 1800),
        Recommendations: richText(redactContactDetails(record.recommendations || record.notes || '', 1800), 1800),
        Outcome: { select: { name: safeStatus(record.outcome, ['Pending', 'Improving', 'Resolved', 'Worsened', 'Escalated'], 'Pending') } },
        Status: { status: { name: safeStatus(status, ['Open', 'In Progress', 'Completed'], 'Open') } },
        'Last Synced At': dateProperty(now),
      });
    }

    // Farmers can create their own crop cases but the current Firestore rules
    // intentionally reserve case updates for organisation staff/admins.
    // Keep the Notion sync successful without attempting a forbidden metadata write.
    const canWriteMetadata = actorRole === 'super_admin' ||
      sameOrganisation && ['field_officer', 'org_admin'].includes(actorRole) ||
      recordType === 'followUp' && ownsRecord;
    if (canWriteMetadata) {
      await patchFirestoreDocument(collectionName, recordId, {
        notionPageId: page.id,
        notionPageUrl: page.url,
        notionPageLastEditedAt: page.last_edited_time || now,
        notionSyncStatus: 'synced',
        notionSyncedAt: now,
      }, token, ['notionSyncError']);
    }

    return res.status(200).json({ ok: true, recordType, notionPageId: page.id, notionPageUrl: page.url });
  } catch (error: any) {
    console.error('[ChaiQ Notion sync]', error?.message || error);
    return res.status(502).json({ error: 'The ChaiQ record was saved, but Notion synchronization failed. It can be retried.' });
  }
}
