import React, { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  Building2,
  ShieldCheck,
  Activity,
  FileText,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  addDoc,
  doc,
  updateDoc,
  Timestamp,
} from '../../lib/firebase';
import { AuditLogEntry, Organisation, UserProfile, UserRole } from '../../types/agritech';
import { UGANDA_TEA_DISTRICTS } from '../../lib/ugandaData';
import { logAuditEvent } from '../../lib/auditService';
import Card from '../Card';
import Button from '../Button';
import Badge from '../Badge';

type AdminTab = 'organisations' | 'users' | 'monitoring' | 'audit';

const orgSchema = z.object({
  name: z.string().min(2, 'Organisation name is required').max(120),
  type: z.enum(['Cooperative', 'Tea Estate', 'Extension NGO', 'Processor']),
  district: z.string().min(2).max(80),
  contactEmail: z.string().email('Enter a valid contact email').optional().or(z.literal('')),
  contactPhone: z.string().max(30).optional(),
});

interface AdminConsoleProps {
  profile: UserProfile;
  organisations: Organisation[];
}

export default function AdminConsole({ profile, organisations }: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('organisations');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [monitoring, setMonitoring] = useState<any>(null);
  const [loadingMonitoring, setLoadingMonitoring] = useState(false);

  const [userSearch, setUserSearch] = useState('');
  const [showOrgModal, setShowOrgModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [orgForm, setOrgForm] = useState({
    name: '',
    type: 'Cooperative' as Organisation['type'],
    district: 'Kabarole',
    contactEmail: '',
    contactPhone: '',
  });

  useEffect(() => {
    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(150)),
      (snap) => setUsers(snap.docs.map((d) => ({ ...d.data() } as UserProfile))),
      (err) => console.warn('Admin users listener:', err)
    );

    const unsubLogs = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(100)),
      (snap) => setAuditLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AuditLogEntry))),
      (err) => console.warn('Admin auditLogs listener:', err)
    );

    return () => {
      unsubUsers();
      unsubLogs();
    };
  }, []);

  const [monitoringError, setMonitoringError] = useState<string | null>(null);

  const fetchMonitoring = async () => {
    setLoadingMonitoring(true);
    setMonitoringError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        const resp = await fetch('/api/monitoring', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          setMonitoring(await resp.json());
          return;
        }
      }
      const fallback = await fetch('/api/health');
      if (fallback.ok) {
        setMonitoring(await fallback.json());
      } else {
        setMonitoringError('Unable to reach the monitoring endpoint.');
      }
    } catch (err) {
      console.warn('Monitoring fetch error:', err);
      setMonitoringError('Unable to reach the monitoring endpoint.');
    } finally {
      setLoadingMonitoring(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'monitoring') {
      fetchMonitoring();
    }
  }, [activeTab]);

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const parsed = orgSchema.parse(orgForm);
      const docRef = await addDoc(collection(db, 'organisations'), {
        name: parsed.name,
        type: parsed.type,
        district: parsed.district,
        region: 'Uganda',
        contactEmail: parsed.contactEmail || '',
        contactPhone: parsed.contactPhone || '',
        status: 'active',
        createdBy: profile.uid,
        createdAt: Timestamp.now(),
      });

      await logAuditEvent({
        action: 'CREATE_ORGANISATION',
        entityType: 'organisation',
        entityId: docRef.id,
        actorRole: profile.role,
        details: `Created ${parsed.type} "${parsed.name}" in ${parsed.district}`,
      });

      setShowOrgModal(false);
      setOrgForm({ name: '', type: 'Cooperative', district: 'Kabarole', contactEmail: '', contactPhone: '' });
      setFeedback({ type: 'success', message: `Organisation "${parsed.name}" created.` });
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFeedback({ type: 'error', message: err.issues[0].message });
      } else {
        setFeedback({ type: 'error', message: err?.message || 'Unable to create organisation.' });
      }
    }
  };

  const handleToggleOrgStatus = async (org: Organisation) => {
    const nextStatus = org.status === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'organisations', org.id), { status: nextStatus });
      await logAuditEvent({
        action: 'UPDATE_ORGANISATION_STATUS',
        entityType: 'organisation',
        entityId: org.id,
        organisationId: org.id,
        actorRole: profile.role,
        details: `Changed ${org.name} status to ${nextStatus}`,
      });
      setFeedback({ type: 'success', message: `${org.name} marked ${nextStatus}.` });
    } catch (err: any) {
      console.error('Toggle org status error:', err);
      setFeedback({ type: 'error', message: err?.message || 'Unable to update organisation status.' });
    }
  };

  const handleUpdateUserAccess = async (
    targetUser: UserProfile,
    role: UserRole,
    organisationId: string
  ) => {
    try {
      const org = organisations.find((o) => o.id === organisationId);
      await updateDoc(doc(db, 'users', targetUser.uid), {
        role,
        organisationId: organisationId || '',
        organisationName: org?.name || '',
        updatedAt: Timestamp.now(),
      });
      await logAuditEvent({
        action: 'UPDATE_USER_ROLE',
        entityType: 'user',
        entityId: targetUser.uid,
        organisationId: organisationId || undefined,
        actorRole: profile.role,
        details: `Set ${targetUser.email} role=${role}, org=${org?.name || 'None'}`,
      });
      setFeedback({ type: 'success', message: `Updated permissions for ${targetUser.displayName}.` });
    } catch (err: any) {
      console.error('Update user role error:', err);
      setFeedback({ type: 'error', message: err?.message || 'Unable to update user permissions.' });
    }
  };

  const filteredUsers = users.filter(
    (u) =>
      u.displayName.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase())
  );

  const tabs: { id: AdminTab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { id: 'organisations', label: 'Organisations', icon: Building2 },
    { id: 'users', label: 'Roles & Permissions', icon: ShieldCheck },
    { id: 'monitoring', label: 'System Monitoring', icon: Activity },
    { id: 'audit', label: 'Audit Logs', icon: FileText },
  ];

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <p className="text-xs font-medium text-muted">ChaiQ Platform Governance</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">System Administration</h1>
        </div>
        <Button size="sm" onClick={() => setShowOrgModal(true)}>
          <Plus size={16} />
          <span>New Organisation</span>
        </Button>
      </div>

      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-primary text-white border-primary'
                  : 'bg-surface text-text-secondary border-border hover:bg-surface-muted'
              }`}
            >
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm font-medium flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 size={18} className="shrink-0" /> : <AlertCircle size={18} className="shrink-0" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {activeTab === 'organisations' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-bold text-text-primary">
            Registered Tea Organisations ({organisations.length})
          </h2>
          {organisations.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-sm text-muted">No tea cooperatives or estates registered yet.</p>
              <Button size="sm" onClick={() => setShowOrgModal(true)}>
                Create First Organisation
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {organisations.map((org) => (
                <div key={org.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-text-primary">{org.name}</p>
                    <p className="text-xs text-muted">
                      {org.type} · {org.district}, Uganda {org.contactEmail ? `· ${org.contactEmail}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Badge variant={org.status === 'active' ? 'success' : 'danger'}>
                      {org.status}
                    </Badge>
                    <Button size="sm" variant="outline" onClick={() => handleToggleOrgStatus(org)}>
                      {org.status === 'active' ? 'Suspend' : 'Activate'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTab === 'users' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-text-primary">User Roles & Access Control</h2>
            <div className="relative w-full sm:w-64">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                placeholder="Search by name or email..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="w-full min-h-[38px] bg-background border border-border rounded-xl pl-8 pr-3 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          <div className="divide-y divide-border">
            {filteredUsers.map((u) => (
              <div key={u.uid} className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-text-primary">{u.displayName}</p>
                  <p className="text-xs text-muted">
                    {u.email} · {u.district || 'Uganda'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Role for ${u.displayName}`}
                    value={u.role}
                    onChange={(e) =>
                      handleUpdateUserAccess(u, e.target.value as UserRole, u.organisationId || '')
                    }
                    className="min-h-[38px] bg-background border border-border rounded-xl px-2.5 text-xs font-semibold"
                  >
                    <option value="farmer">Farmer</option>
                    <option value="field_officer">Field Officer</option>
                    <option value="org_admin">Org Admin</option>
                    <option value="super_admin">Super Admin</option>
                  </select>

                  <select
                    aria-label={`Organisation for ${u.displayName}`}
                    value={u.organisationId || ''}
                    onChange={(e) =>
                      handleUpdateUserAccess(u, u.role, e.target.value)
                    }
                    className="min-h-[38px] bg-background border border-border rounded-xl px-2.5 text-xs font-semibold"
                  >
                    <option value="">No Organisation</option>
                    {organisations.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {activeTab === 'monitoring' && (
        <Card className="p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-text-primary">System Monitoring</h2>
              <p className="text-xs text-muted">Live API runtime and platform directory metrics</p>
            </div>
            <Button size="sm" variant="outline" onClick={fetchMonitoring} disabled={loadingMonitoring}>
              <RefreshCw size={14} className={loadingMonitoring ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </Button>
          </div>

          {monitoringError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{monitoringError}</span>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">AI Service Status</p>
              <p className="text-base font-bold text-text-primary">
                {monitoring?.aiConfigured ? 'Configured' : 'Key Required'}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">Server Uptime</p>
              <p className="text-base font-bold text-text-primary tabular-nums">
                {monitoring ? `${monitoring.uptimeSeconds}s` : '—'}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">AI Diagnoses / Errors</p>
              <p className="text-base font-bold text-text-primary tabular-nums">
                {monitoring && typeof monitoring.aiDiagnosesCount === 'number'
                  ? `${monitoring.aiDiagnosesCount} / ${monitoring.aiDiagnosesErrors}`
                  : '—'}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">Avg AI Latency</p>
              <p className="text-base font-bold text-text-primary tabular-nums">
                {monitoring && typeof monitoring.avgAiLatencyMs === 'number'
                  ? `${monitoring.avgAiLatencyMs} ms`
                  : '—'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-1">
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">Active Organisations</p>
              <p className="text-base font-bold text-text-primary tabular-nums">
                {organisations.filter((o) => o.status === 'active').length} / {organisations.length}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">Directory Users</p>
              <p className="text-base font-bold text-text-primary tabular-nums">{users.length}</p>
            </div>
            <div className="p-4 rounded-xl bg-background border border-border space-y-1">
              <p className="text-xs text-muted">Recent Audit Events</p>
              <p className="text-base font-bold text-text-primary tabular-nums">{auditLogs.length}</p>
            </div>
          </div>
        </Card>
      )}

      {activeTab === 'audit' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-bold text-text-primary">Immutable Audit Logs</h2>
          {auditLogs.length === 0 ? (
            <p className="text-sm text-muted py-8 text-center">No audit events recorded yet.</p>
          ) : (
            <div className="divide-y divide-border">
              {auditLogs.map((log) => {
                const ts =
                  log.createdAt && typeof log.createdAt.toDate === 'function'
                    ? log.createdAt.toDate().toLocaleString('en-GB')
                    : '';
                return (
                  <div key={log.id} className="py-3 flex flex-wrap items-start justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-bold text-text-primary">
                        {log.action} · <span className="text-primary">{log.entityType}</span>
                      </p>
                      <p className="text-text-secondary">{log.details}</p>
                      <p className="text-muted">
                        Actor: {log.actorEmail || log.actorId} ({log.actorRole || 'user'})
                      </p>
                    </div>
                    <span className="text-muted font-mono tabular-nums">{ts}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {showOrgModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">Register Organisation</h3>
              <button
                type="button"
                onClick={() => setShowOrgModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateOrg} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Organisation Name</label>
                <input
                  required
                  type="text"
                  placeholder="e.g. Mpanga Tea Growers Cooperative"
                  value={orgForm.name}
                  onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                  className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-text-secondary">Type</label>
                  <select
                    value={orgForm.type}
                    onChange={(e) => setOrgForm({ ...orgForm, type: e.target.value as any })}
                    className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="Cooperative">Cooperative</option>
                    <option value="Tea Estate">Tea Estate</option>
                    <option value="Extension NGO">Extension NGO</option>
                    <option value="Processor">Processor</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-text-secondary">District</label>
                  <select
                    value={orgForm.district}
                    onChange={(e) => setOrgForm({ ...orgForm, district: e.target.value })}
                    className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {UGANDA_TEA_DISTRICTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Contact Email</label>
                <input
                  type="email"
                  placeholder="agronomy@mpangatea.ug"
                  value={orgForm.contactEmail}
                  onChange={(e) => setOrgForm({ ...orgForm, contactEmail: e.target.value })}
                  className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <Button type="submit" fullWidth>
                Create Organisation
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
