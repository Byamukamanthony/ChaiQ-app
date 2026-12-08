import { auth } from './firebase';

export type ChaiQNotionRecordType = 'case' | 'followUp' | 'fieldVisit';

/** Mirror an existing ChaiQ record to Notion. Best-effort so a Notion outage never blocks ChaiQ. */
export async function syncNotionRecord(recordType: ChaiQNotionRecordType, recordId: string): Promise<void> {
  if (!recordId || !auth.currentUser) return;
  try {
    const token = await auth.currentUser.getIdToken();
    const response = await fetch('/api/notion/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ recordType, recordId }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      console.warn('[ChaiQ Notion sync] ChaiQ remains available; Notion sync was not completed:', payload.error || response.status);
    }
  } catch (error) {
    console.warn('[ChaiQ Notion sync] Non-blocking sync failure:', error);
  }
}

/** Pull a case's latest authorised extension notes and status from its Notion mirror. */
export async function refreshCaseFromNotion(caseId: string): Promise<{ ok: boolean; error?: string }> {
  if (!caseId || !auth.currentUser) return { ok: false, error: 'Sign in as an extension officer first.' };
  try {
    const token = await auth.currentUser.getIdToken();
    const response = await fetch('/api/notion/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ caseId }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: payload.error || 'Unable to refresh from Notion.' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Notion is temporarily unavailable.' };
  }
}
