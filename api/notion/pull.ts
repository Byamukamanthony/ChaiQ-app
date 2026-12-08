import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { getFirestoreDocument, patchFirestoreDocument } from '../_lib/firestoreRest';
import { getPlainText, notionDataSourceId, queryNotionDataSource } from '../_lib/notion';

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (code: number) => Res; setHeader: (name: string, value: string) => void; json: (body: unknown) => void };

const app = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(app);
const schema = z.object({ caseId: z.string().min(1).max(160) });

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A valid case ID is required.' });
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required.' });
  const token = value.slice(7);

  let uid = '';
  try { uid = (await adminAuth.verifyIdToken(token)).uid; }
  catch { return res.status(401).json({ error: 'Invalid or expired session.' }); }

  const actor = await getFirestoreDocument('users', uid, token);
  if (!actor) return res.status(403).json({ error: 'A ChaiQ user profile is required.' });
  if (!['field_officer', 'org_admin', 'super_admin'].includes(String(actor.role || ''))) {
    return res.status(403).json({ error: 'Only authorised extension officers can pull Notion case updates.' });
  }

  const current = await getFirestoreDocument('cases', parsed.data.caseId, token);
  if (!current) return res.status(404).json({ error: 'ChaiQ case not found or access is not permitted.' });
  if (actor.role !== 'super_admin' && (!actor.organisationId || !current.organisationId || actor.organisationId !== current.organisationId)) {
    return res.status(403).json({ error: 'This case belongs to a different organisation.' });
  }

  try {
    const dataSourceId = notionDataSourceId(process.env.NOTION_CASES_DATA_SOURCE_ID);
    if (!dataSourceId || !process.env.NOTION_API_KEY) return res.status(503).json({ error: 'Notion case data source is not configured.' });
    const found = await queryNotionDataSource(dataSourceId, {
      page_size: 1,
      filter: { property: 'ChaiQ Case ID', rich_text: { equals: parsed.data.caseId } },
    });
    const page = Array.isArray(found.results) ? found.results[0] : null;
    if (!page) return res.status(404).json({ error: 'No matching Notion case exists yet. Sync the case to Notion first.' });

    const p = page.properties || {};
    const status = p.Status?.status?.name;
    const allowed = ['Open', 'Assigned', 'Monitoring', 'Resolved', 'Escalated'];
    const updates: Record<string, any> = {
      notionPageId: page.id,
      notionPageUrl: page.url,
      notionPageLastEditedAt: page.last_edited_time || null,
      notionSyncStatus: 'synced',
      notionPulledAt: new Date().toISOString(),
    };
    if (allowed.includes(status)) updates.status = status;
    const assignedOfficerName = getPlainText(p['Assigned Officer']);
    const agronomicNotes = getPlainText(p['Extension Notes']);
    if (assignedOfficerName) updates.assignedOfficerName = assignedOfficerName.slice(0, 100);
    if (agronomicNotes) updates.agronomicNotes = agronomicNotes.slice(0, 1500);
    const reviewed = p['Last Reviewed']?.date?.start;
    if (reviewed) updates.lastNotionReviewedAt = reviewed;

    await patchFirestoreDocument('cases', parsed.data.caseId, updates, token);
    return res.status(200).json({
      ok: true,
      caseId: parsed.data.caseId,
      status: updates.status || current.status || 'Open',
      assignedOfficerName: updates.assignedOfficerName || current.assignedOfficerName || '',
      agronomicNotes: updates.agronomicNotes || current.agronomicNotes || '',
      notionPageUrl: page.url,
    });
  } catch (error: any) {
    console.error('[ChaiQ Notion pull]', error?.message || error);
    return res.status(502).json({ error: 'Could not retrieve the latest Notion case update.' });
  }
}
