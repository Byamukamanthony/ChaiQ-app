import { auth, db, collection, addDoc, Timestamp } from './firebase';

export async function logAuditEvent(params: {
  action: string;
  entityType: string;
  entityId?: string;
  organisationId?: string;
  actorRole?: string;
  details?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const payload: Record<string, any> = {
      actorId: user.uid,
      actorEmail: user.email || '',
      actorRole: params.actorRole || 'user',
      action: params.action,
      entityType: params.entityType,
      details: (params.details || '').slice(0, 950),
      createdAt: Timestamp.now(),
    };
    if (params.organisationId) payload.organisationId = params.organisationId;
    if (params.entityId) payload.entityId = params.entityId;
    await addDoc(collection(db, 'auditLogs'), payload);
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}
