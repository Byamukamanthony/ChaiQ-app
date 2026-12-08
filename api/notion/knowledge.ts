import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { getVerifiedTeaGuidance } from '../_lib/notion';

type Req = { method?: string; headers: Record<string, string | string[] | undefined> };
type Res = { status: (code: number) => Res; setHeader: (name: string, value: string) => void; json: (body: unknown) => void };

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    await adminAuth.verifyIdToken(value.slice(7));
    const guidance = await getVerifiedTeaGuidance();
    return res.status(200).json({ guidance });
  } catch (error: any) {
    console.error('[ChaiQ Notion knowledge]', error?.message || error);
    return res.status(error?.status === 401 ? 401 : 502).json({ error: 'Verified agricultural knowledge is temporarily unavailable.' });
  }
}
