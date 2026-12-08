import { auth } from './firebase';

export type ChaiQNotionRecordType = 'case' | 'followUp' | 'fieldVisit';

/**
 * Mirrors an existing ChaiQ record to Notion. This is deliberately best-effort:
 * a Notion outage must never prevent a farmer or extension officer using ChaiQ.
 */
export async function syncNotionRecord(recordType: ChaiQNotionRecordType, recordId: string): Promise<void> {
  if (!recordId || !auth.currentUser) return;
  try {
    const token = await auth.currentUser.getIdToken();
    const response = await fetch('/api/notion/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ recordType, recordId }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      console.warn('[ChaiQ Notion sync] Record remains available in ChaiQ; Notion sync was not completed:', payload.error || response.status);
    }
  } catch (error) {
    console.warn('[ChaiQ Notion sync] Non-blocking sync failure:', error);
  }
}
