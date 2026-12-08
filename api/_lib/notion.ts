const NOTION_VERSION = '2026-03-11';
const NOTION_API_BASE = 'https://api.notion.com/v1';

type JsonRecord = Record<string, any>;

export function notionDataSourceId(value: string | undefined): string {
  return String(value || '').replace(/[^a-fA-F0-9]/g, '');
}

export function isNotionConfigured(): boolean {
  return Boolean(process.env.NOTION_API_KEY);
}

export async function notionRequest<T = JsonRecord>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' = 'GET',
  body?: JsonRecord
): Promise<T> {
  const token = process.env.NOTION_API_KEY;
  if (!token) throw new Error('NOTION_API_KEY is not configured.');

  const response = await fetch(`${NOTION_API_BASE}/${path.replace(/^\/+/, '')}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof payload?.message === 'string' ? payload.message : `Notion API returned HTTP ${response.status}.`;
    const error = new Error(message) as Error & { status?: number; retryAfter?: string };
    error.status = response.status;
    error.retryAfter = response.headers.get('Retry-After') || undefined;
    throw error;
  }
  return payload as T;
}

export function richText(value: unknown, maxLength = 1800) {
  const text = String(value ?? '').trim().slice(0, maxLength);
  if (!text) return { rich_text: [] };
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += 1800) chunks.push(text.slice(i, i + 1800));
  return {
    rich_text: chunks.map((content) => ({ type: 'text', text: { content } })),
  };
}

export function titleProperty(value: unknown) {
  return { title: [{ type: 'text', text: { content: String(value || 'ChaiQ record').slice(0, 1800) } }] };
}

export function dateProperty(value: string | null) {
  return { date: value ? { start: value } : null };
}

export function toIsoDate(value: any): string | null {
  if (!value) return null;
  try {
    if (typeof value?.toDate === 'function') return value.toDate().toISOString();
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'string') {
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
    }
    if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000).toISOString();
  } catch {
    return null;
  }
  return null;
}

export async function upsertNotionPage(
  dataSourceId: string,
  keyProperty: string,
  keyValue: string,
  properties: JsonRecord
): Promise<{ id: string; url: string; last_edited_time?: string }> {
  const dataSource = notionDataSourceId(dataSourceId);
  if (!dataSource) throw new Error('The required Notion data source ID is not configured.');

  const query = await notionRequest<JsonRecord>(`data_sources/${dataSource}/query`, 'POST', {
    page_size: 1,
    filter: { property: keyProperty, rich_text: { equals: keyValue } },
  });
  const existing = Array.isArray(query.results) ? query.results[0] : null;
  const page = existing
    ? await notionRequest<JsonRecord>(`pages/${existing.id}`, 'PATCH', { properties })
    : await notionRequest<JsonRecord>('pages', 'POST', {
        parent: { type: 'data_source_id', data_source_id: dataSource },
        properties,
      });

  return { id: page.id, url: page.url, last_edited_time: page.last_edited_time };
}

export async function queryNotionDataSource(dataSourceId: string, body: JsonRecord = {}) {
  const dataSource = notionDataSourceId(dataSourceId);
  if (!dataSource) throw new Error('The required Notion data source ID is not configured.');
  return notionRequest<JsonRecord>(`data_sources/${dataSource}/query`, 'POST', body);
}

export function getPlainText(property: any): string {
  if (!property) return '';
  if (Array.isArray(property.rich_text)) return property.rich_text.map((item: any) => item.plain_text || item.text?.content || '').join('');
  if (Array.isArray(property.title)) return property.title.map((item: any) => item.plain_text || item.text?.content || '').join('');
  return '';
}

export async function getVerifiedTeaGuidance(limit = 8): Promise<Array<{ topic: string; guidance: string; source: string; sourceUrl: string }>> {
  const dataSourceId = process.env.NOTION_KNOWLEDGE_DATA_SOURCE_ID;
  if (!process.env.NOTION_API_KEY || !dataSourceId) return [];

  const result = await queryNotionDataSource(dataSourceId, {
    page_size: Math.max(1, Math.min(20, limit)),
    filter: {
      and: [
        { property: 'Crop', select: { equals: 'Tea' } },
        { property: 'Review Status', select: { equals: 'Verified' } },
      ],
    },
  });

  return (Array.isArray(result.results) ? result.results : []).map((page: any) => {
    const p = page.properties || {};
    return {
      topic: getPlainText(p['Name']) || getPlainText(p['Condition or Topic']),
      guidance: getPlainText(p['Verified Guidance']),
      source: getPlainText(p['Source Name']),
      sourceUrl: p['Source URL']?.url || '',
    };
  }).filter((item: any) => item.topic && item.guidance);
}
