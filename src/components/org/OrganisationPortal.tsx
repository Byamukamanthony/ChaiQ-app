import React, { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import {
  Building2,
  Users,
  Sprout,
  ClipboardList,
  UserCheck,
  MapPin,
  CalendarCheck,
  Download,
  Printer,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  db,
  collection,
  query,
  where,
  limit,
  onSnapshot,
  addDoc,
  doc,
  updateDoc,
  Timestamp,
  handleFirestoreError,
  formatFriendlyFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { refreshCaseFromNotion, syncNotionRecord } from '../../lib/notionSync';
import {
  CaseStatus,
  CropCase,
  CropObservation,
  Farm,
  FieldVisit,
  FollowUpOutcome,
  FollowUpRecord,
  Organisation,
  UserProfile,
} from '../../types/agritech';
import { downloadCsv } from '../../lib/exportUtils';
import { logAuditEvent } from '../../lib/auditService';
import Card from '../Card';
import Button from '../Button';
import Badge from '../Badge';
import Skeleton from '../Skeleton';

type OrgTab = 'overview' | 'farmers' | 'cases' | 'officers' | 'visits' | 'followups' | 'reports';

const visitSchema = z.object({
  farmerId: z.string().min(1, 'Select a farmer'),
  farmId: z.string().min(1, 'Select a farm'),
  visitDate: z.string().min(1, 'Visit date is required'),
  findings: z.string().min(5, 'Enter visit findings (min 5 characters)').max(1500),
  recommendations: z.string().min(5, 'Enter agronomic recommendations').max(1500),
  followUpRequired: z.boolean(),
});

interface OrganisationPortalProps {
  profile: UserProfile;
  organisations: Organisation[];
}

export default function OrganisationPortal({ profile, organisations }: OrganisationPortalProps) {
  const isSuperAdmin = profile.role === 'super_admin';
  const [selectedOrgId, setSelectedOrgId] = useState<string>(
    profile.organisationId || (isSuperAdmin ? organisations[0]?.id || '' : '')
  );
  const [activeTab, setActiveTab] = useState<OrgTab>('overview');
  const [loading, setLoading] = useState(true);

  const [members, setMembers] = useState<UserProfile[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [observations, setObservations] = useState<CropObservation[]>([]);
  const [cases, setCases] = useState<CropCase[]>([]);
  const [visits, setVisits] = useState<FieldVisit[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRecord[]>([]);

  const [searchTerm, setSearchTerm] = useState('');
  const [caseStatusFilter, setCaseStatusFilter] = useState<'All' | CaseStatus>('All');
  const [selectedFarmerId, setSelectedFarmerId] = useState<string | null>(null);
  const [editingCaseNotesId, setEditingCaseNotesId] = useState<string | null>(null);
  const [caseNotesDraft, setCaseNotesDraft] = useState('');
  const [showVisitModal, setShowVisitModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [visitForm, setVisitForm] = useState({
    farmerId: '',
    farmId: '',
    visitDate: new Date().toISOString().split('T')[0],
    findings: '',
    recommendations: '',
    followUpRequired: true,
  });

  useEffect(() => {
    if (profile.organisationId && !selectedOrgId) {
      setSelectedOrgId(profile.organisationId);
    } else if (!selectedOrgId && isSuperAdmin && organisations.length > 0) {
      setSelectedOrgId(organisations[0].id);
    }
  }, [organisations, selectedOrgId, profile.organisationId, isSuperAdmin]);

  useEffect(() => {
    if (!selectedOrgId) {
      setLoading(false);
      return;
    }
    setLoading(true);

    const unsubs: (() => void)[] = [];

    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), where('organisationId', '==', selectedOrgId)),
        (snap) => {
          setMembers(snap.docs.map((d) => ({ ...d.data() } as UserProfile)));
          setLoading(false);
        },
        (err) => {
          setLoading(false);
          handleFirestoreError(err, OperationType.LIST, 'users');
        }
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'farms'), where('organisationId', '==', selectedOrgId)),
        (snap) => setFarms(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Farm))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'farms')
      )
    );

    const sortByCreatedDesc = <T extends { createdAt?: any }>(items: T[]) =>
      items.sort((a, b) => {
        const aMs = typeof a.createdAt?.toMillis === 'function' ? a.createdAt.toMillis() : 0;
        const bMs = typeof b.createdAt?.toMillis === 'function' ? b.createdAt.toMillis() : 0;
        return bMs - aMs;
      });

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'observations'),
          where('organisationId', '==', selectedOrgId),
          limit(100)
        ),
        (snap) =>
          setObservations(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CropObservation)))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'observations')
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'cases'),
          where('organisationId', '==', selectedOrgId),
          limit(100)
        ),
        (snap) =>
          setCases(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CropCase)))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'cases')
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'fieldVisits'),
          where('organisationId', '==', selectedOrgId),
          limit(100)
        ),
        (snap) =>
          setVisits(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FieldVisit)))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'fieldVisits')
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'followUps'),
          where('organisationId', '==', selectedOrgId),
          limit(100)
        ),
        (snap) =>
          setFollowUps(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FollowUpRecord)))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'followUps')
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [selectedOrgId]);

  const currentOrg = organisations.find((o) => o.id === selectedOrgId);
  const farmers = useMemo(() => members.filter((m) => m.role === 'farmer'), [members]);
  const officers = useMemo(
    () => members.filter((m) => m.role === 'field_officer' || m.role === 'org_admin'),
    [members]
  );

  const totalAcreage = useMemo(
    () => farms.reduce((sum, f) => sum + (Number(f.acreage) || 0), 0),
    [farms]
  );

  const environmentalCoverage = useMemo(() => {
    const fields = [
      { key: 'airTempC' as const, label: 'Air temperature', unit: '°C' },
      { key: 'soilTempC' as const, label: 'Soil temperature', unit: '°C' },
      { key: 'soilMoisture' as const, label: 'Soil moisture', unit: '%' },
      { key: 'soilPh' as const, label: 'Soil pH', unit: '' },
      { key: 'humidityPct' as const, label: 'Relative humidity', unit: '%' },
      { key: 'rainfallMm' as const, label: 'Rainfall', unit: ' mm' },
    ];
    return fields.map((field) => {
      const values = farms
        .map((farm) => farm[field.key])
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
      return {
        ...field,
        count: values.length,
        average: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      };
    });
  }, [farms]);

  const openCasesCount = useMemo(
    () => cases.filter((c) => c.status !== 'Resolved').length,
    [cases]
  );

  const pendingFollowUpsCount = useMemo(
    () => followUps.filter((f) => f.outcome === 'Pending').length,
    [followUps]
  );

  const districtBreakdown = useMemo(() => {
    const map = new Map<string, { farms: number; acres: number; cases: number }>();
    farms.forEach((f) => {
      const entry = map.get(f.district) || { farms: 0, acres: 0, cases: 0 };
      entry.farms += 1;
      entry.acres += Number(f.acreage) || 0;
      map.set(f.district, entry);
    });
    cases.forEach((c) => {
      const dist = c.district || 'Unknown';
      const entry = map.get(dist) || { farms: 0, acres: 0, cases: 0 };
      entry.cases += 1;
      map.set(dist, entry);
    });
    return Array.from(map.entries());
  }, [farms, cases]);

  const filteredFarmers = farmers.filter(
    (f) =>
      (f.displayName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (f.district || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (f.phone || '').includes(searchTerm)
  );

  const filteredCases = cases.filter(
    (c) =>
      (caseStatusFilter === 'All' || c.status === caseStatusFilter) &&
      ((c.diseaseName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (c.farmerName || '').toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const handleUpdateCase = async (
    item: CropCase,
    updates: Partial<Pick<CropCase, 'status' | 'assignedOfficerId' | 'assignedOfficerName' | 'agronomicNotes'>>
  ) => {
    const safeUpdates: Record<string, any> = { ...updates, updatedAt: Timestamp.now() };
    if (typeof safeUpdates.assignedOfficerName === 'string') {
      safeUpdates.assignedOfficerName = safeUpdates.assignedOfficerName.trim().slice(0, 100);
    }
    if (typeof safeUpdates.agronomicNotes === 'string') {
      safeUpdates.agronomicNotes = safeUpdates.agronomicNotes.trim().slice(0, 1500);
    }
    try {
      const casePath = `cases/${item.id}`;
      try {
        await updateDoc(doc(db, 'cases', item.id), safeUpdates);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, casePath);
      }
      void syncNotionRecord('case', item.id);
      await logAuditEvent({
        action: 'UPDATE_CROP_CASE',
        entityType: 'case',
        entityId: item.id,
        organisationId: selectedOrgId,
        actorRole: profile.role,
        details: `Updated case ${item.diseaseName}: ${JSON.stringify(updates)}`,
      });
      setFeedback({ type: 'success', message: 'Case updated.' });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFriendlyFirestoreError(err, 'Unable to update crop-health case.'),
      });
    }
  };

  const handleToggleOfficerRole = async (member: UserProfile, targetRole: 'farmer' | 'field_officer') => {
    if (member.uid === profile.uid) {
      setFeedback({ type: 'error', message: 'You cannot modify your own role here.' });
      return;
    }
    try {
      const memberPath = `users/${member.uid}`;
      try {
        await updateDoc(doc(db, 'users', member.uid), {
          role: targetRole,
          updatedAt: Timestamp.now(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, memberPath);
      }
      await logAuditEvent({
        action: 'CHANGE_ORG_MEMBER_ROLE',
        entityType: 'user',
        entityId: member.uid,
        organisationId: selectedOrgId,
        actorRole: profile.role,
        details: `Changed ${member.displayName} role to ${targetRole}`,
      });
      setFeedback({
        type: 'success',
        message: `${member.displayName || 'Member'} is now ${(targetRole || 'farmer').replace(/_/g, ' ')}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFriendlyFirestoreError(err, 'Unable to update member role.'),
      });
    }
  };

  const handleCreateVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const parsed = visitSchema.parse(visitForm);
      const farmer = members.find((m) => m.uid === parsed.farmerId);
      const farm = farms.find((f) => f.id === parsed.farmId);

      try {
        const visitRef = await addDoc(collection(db, 'fieldVisits'), {
          organisationId: selectedOrgId,
          officerId: profile.uid,
          officerName: (profile.displayName || 'Officer').trim().slice(0, 100) || 'Officer',
          farmerId: parsed.farmerId,
          farmerName: (farmer?.displayName || 'Farmer').trim().slice(0, 100) || 'Farmer',
          farmId: parsed.farmId,
          farmName: (farm?.name || 'Farm').trim().slice(0, 120) || 'Farm',
          visitDate: parsed.visitDate,
          findings: parsed.findings,
          recommendations: parsed.recommendations,
          followUpRequired: parsed.followUpRequired,
          createdAt: Timestamp.now(),
        });
        void syncNotionRecord('fieldVisit', visitRef.id);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'fieldVisits');
      }

      await logAuditEvent({
        action: 'LOG_FIELD_VISIT',
        entityType: 'fieldVisit',
        organisationId: selectedOrgId,
        actorRole: profile.role,
        details: `Logged visit to ${farm?.name || 'farm'} on ${parsed.visitDate}`,
      });

      setShowVisitModal(false);
      setVisitForm({
        farmerId: '',
        farmId: '',
        visitDate: new Date().toISOString().split('T')[0],
        findings: '',
        recommendations: '',
        followUpRequired: true,
      });
      setFeedback({ type: 'success', message: 'Field visit record saved.' });
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        setFeedback({ type: 'error', message: err.issues[0].message });
      } else {
        setFeedback({
          type: 'error',
          message: formatFriendlyFirestoreError(err, 'Unable to log visit.'),
        });
      }
    }
  };

  const handleUpdateFollowUp = async (item: FollowUpRecord, outcome: FollowUpOutcome) => {
    try {
      const followUpPath = `followUps/${item.id}`;
      try {
        await updateDoc(doc(db, 'followUps', item.id), {
          outcome,
          updatedBy: profile.uid,
          updatedAt: Timestamp.now(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, followUpPath);
      }
      void syncNotionRecord('followUp', item.id);
      setFeedback({ type: 'success', message: `Follow-up marked as ${outcome}.` });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFriendlyFirestoreError(err, 'Unable to update follow-up status.'),
      });
    }
  };

  const handleExportCasesCsv = async () => {
    downloadCsv(
      `chaiq-${currentOrg?.name?.toLowerCase().replace(/\s+/g, '-') || 'org'}-cases.csv`,
      ['Case ID', 'Farmer', 'Farm', 'District', 'Condition', 'Severity', 'Status', 'Officer', 'Notes'],
      cases.map((c) => [
        c.id,
        c.farmerName || '',
        c.farmName || '',
        c.district || '',
        c.diseaseName,
        c.severity,
        c.status,
        c.assignedOfficerName || 'Unassigned',
        c.agronomicNotes || '',
      ])
    );
    await logAuditEvent({
      action: 'EXPORT_ORG_CSV',
      entityType: 'case',
      organisationId: selectedOrgId,
      actorRole: profile.role,
      details: `Exported ${cases.length} cases to CSV`,
    });
  };

  const handleExportVisitsCsv = async () => {
    downloadCsv(
      `chaiq-field-visits-${new Date().toISOString().split('T')[0]}.csv`,
      ['Visit Date', 'Officer', 'Farmer', 'Farm', 'Findings', 'Recommendations', 'Follow-up Required'],
      visits.map((v) => [
        v.visitDate,
        v.officerName || '',
        v.farmerName || '',
        v.farmName || '',
        v.findings,
        v.recommendations,
        v.followUpRequired ? 'Yes' : 'No',
      ])
    );
  };

  const handleExportFarmersCsv = async () => {
    downloadCsv(
      `chaiq-${currentOrg?.name?.toLowerCase().replace(/\s+/g, '-') || 'org'}-farmers.csv`,
      ['Name', 'District', 'Sub-County', 'Phone', 'Preferred Language', 'Registered Farms'],
      farmers.map((f) => [
        f.displayName,
        f.district || '',
        f.subCounty || '',
        f.phone || '',
        f.preferredLanguage || 'English',
        String(farms.filter((farm) => farm.farmerId === f.uid).length),
      ])
    );
  };

  if (!selectedOrgId) {
    return (
      <Card className="p-8 text-center space-y-3">
        <Building2 size={32} className="text-primary mx-auto" />
        <h2 className="text-lg font-bold text-text-primary">No Organisation Assigned</h2>
        <p className="text-sm text-muted max-w-md mx-auto">
          Select or link your Uganda tea cooperative or estate from your Profile &amp; Settings page.
        </p>
      </Card>
    );
  }

  const tabs: { id: OrgTab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { id: 'overview', label: 'Overview', icon: Building2 },
    { id: 'farmers', label: 'Farmers', icon: Users },
    { id: 'cases', label: 'Cases', icon: ClipboardList },
    { id: 'officers', label: 'Officers', icon: UserCheck },
    { id: 'visits', label: 'Field Visits', icon: MapPin },
    { id: 'followups', label: 'Follow-ups', icon: CalendarCheck },
    { id: 'reports', label: 'Exports', icon: Download },
  ];

  const selectedFarmer = members.find((m) => m.uid === selectedFarmerId);
  const selectedFarmerFarms = farms.filter((f) => f.farmerId === selectedFarmerId);
  const selectedFarmerObservations = observations.filter((o) => o.farmerId === selectedFarmerId);

  return (
    <div className="space-y-6 pb-20">
      {/* Organisation Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4 no-print">
        <div>
          <p className="text-xs font-medium text-muted">
            ChaiQ Organisation Workspace · {currentOrg?.district || 'Uganda'}
          </p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">
            {currentOrg?.name || 'Organisation Portal'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isSuperAdmin && organisations.length > 1 && (
            <select
              aria-label="Switch organisation"
              value={selectedOrgId}
              onChange={(e) => setSelectedOrgId(e.target.value)}
              className="min-h-[38px] bg-surface border border-border rounded-xl px-3 text-xs font-semibold text-text-primary"
            >
              {organisations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.district})
                </option>
              ))}
            </select>
          )}
          <Button size="sm" onClick={() => setShowVisitModal(true)}>
            <Plus size={16} />
            <span>Log Field Visit</span>
          </Button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 no-print">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#111312] text-white border-[#111312] dark:bg-lime dark:text-[#111312] dark:border-lime'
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
          className={`p-3.5 rounded-xl border text-sm font-medium flex items-center gap-2 no-print ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 size={18} className="shrink-0" /> : <AlertCircle size={18} className="shrink-0" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
        </div>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Card className="p-4 space-y-1">
                  <p className="text-xs font-medium text-muted">Registered Farmers</p>
                  <p className="text-2xl font-bold text-text-primary tabular-nums">{farmers.length}</p>
                  <p className="text-[11px] text-primary font-semibold tabular-nums">
                    {farms.length} farms · {totalAcreage.toFixed(1)} ac
                  </p>
                </Card>
                <Card className="p-4 space-y-1">
                  <p className="text-xs font-medium text-muted">Active Health Cases</p>
                  <p className="text-2xl font-bold text-text-primary tabular-nums">{openCasesCount}</p>
                  <p className="text-[11px] text-muted tabular-nums">{cases.length} total logged</p>
                </Card>
                <Card className="p-4 space-y-1">
                  <p className="text-xs font-medium text-muted">Field Visits</p>
                  <p className="text-2xl font-bold text-text-primary tabular-nums">{visits.length}</p>
                  <p className="text-[11px] text-muted tabular-nums">{officers.length} field staff</p>
                </Card>
                <Card className="p-4 space-y-1">
                  <p className="text-xs font-medium text-muted">Pending Follow-ups</p>
                  <p className="text-2xl font-bold text-text-primary tabular-nums">{pendingFollowUpsCount}</p>
                  <p className="text-[11px] text-muted tabular-nums">{observations.length} scans</p>
                </Card>
              </div>

              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-text-primary">Farm Environment Monitoring</h2>
                    <p className="text-xs text-muted">Average of recorded farm readings · {farms.length} registered farms</p>
                  </div>
                  <Badge variant={environmentalCoverage.some((item) => item.count > 0) ? 'success' : 'neutral'}>
                    {environmentalCoverage.some((item) => item.count > 0)
                      ? `${Math.max(...environmentalCoverage.map((item) => item.count))} farms reporting`
                      : 'No readings yet'}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {environmentalCoverage.map((item) => (
                    <div key={item.key} className="rounded-xl bg-background p-3 space-y-1">
                      <p className="text-xs font-medium text-muted">{item.label}</p>
                      <p className="text-lg font-bold text-text-primary tabular-nums">
                        {item.average !== null ? `${item.average.toFixed(1)}${item.unit}` : '--'}
                      </p>
                      <p className="text-[10px] text-muted">{item.count} of {farms.length} farms recorded</p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-muted">Only submitted farm readings are included. Missing values are excluded, not treated as zero.</p>
              </Card>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Card className="p-5 space-y-3">
                  <h2 className="text-base font-bold text-text-primary">District Coverage</h2>
                  {districtBreakdown.length === 0 ? (
                    <p className="text-xs text-muted">No farms or cases recorded in this organisation yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border text-xs text-muted text-left">
                            <th className="py-2 font-semibold">District</th>
                            <th className="py-2 font-semibold text-right">Farms</th>
                            <th className="py-2 font-semibold text-right">Acres</th>
                            <th className="py-2 font-semibold text-right">Cases</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {districtBreakdown.map(([district, stats]) => (
                            <tr key={district}>
                              <td className="py-2.5 font-semibold text-text-primary">{district}</td>
                              <td className="py-2.5 text-right tabular-nums">{stats.farms}</td>
                              <td className="py-2.5 text-right tabular-nums">{stats.acres.toFixed(1)}</td>
                              <td className="py-2.5 text-right tabular-nums">{stats.cases}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                <Card className="p-5 space-y-3">
                  <h2 className="text-base font-bold text-text-primary">Recent Observations</h2>
                  {observations.length === 0 ? (
                    <p className="text-xs text-muted">No farmer scans submitted under this organisation yet.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {observations.slice(0, 5).map((obs) => (
                        <div key={obs.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-text-primary truncate">{obs.diseaseName || 'Observation'}</p>
                            <p className="text-xs text-muted truncate">
                              {obs.farmerName || 'Farmer'} · {obs.farmName || obs.district || 'Uganda'}
                            </p>
                          </div>
                          <Badge variant={(obs.severity || 'Low').toLowerCase() as any}>{obs.severity || 'Low'}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}

          {activeTab === 'farmers' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <Card className="p-5 lg:col-span-2 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-bold text-text-primary">Farmer Directory ({farmers.length})</h2>
                  <div className="relative w-full sm:w-64">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input
                      type="text"
                      placeholder="Search farmer or district..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full min-h-[38px] bg-background border border-border rounded-xl pl-8 pr-3 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                  </div>
                </div>

                {filteredFarmers.length === 0 ? (
                  <p className="text-sm text-muted py-6 text-center">No affiliated farmers found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs text-muted text-left">
                          <th className="py-2 font-semibold">Farmer</th>
                          <th className="py-2 font-semibold">District</th>
                          <th className="py-2 font-semibold">Phone</th>
                          <th className="py-2 font-semibold text-right">Farms</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {filteredFarmers.map((farmer) => {
                          const farmCount = farms.filter((f) => f.farmerId === farmer.uid).length;
                          return (
                            <tr
                              key={farmer.uid}
                              onClick={() => setSelectedFarmerId(farmer.uid)}
                              className="hover:bg-background cursor-pointer"
                            >
                              <td className="py-2.5 font-semibold text-text-primary">{farmer.displayName}</td>
                              <td className="py-2.5 text-text-secondary">{farmer.district || 'Unset'}</td>
                              <td className="py-2.5 text-muted tabular-nums">{farmer.phone || '—'}</td>
                              <td className="py-2.5 text-right font-semibold text-primary tabular-nums">{farmCount}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-base font-bold text-text-primary">Farm Profile Inspector</h2>
                {!selectedFarmer ? (
                  <p className="text-xs text-muted py-6">
                    Select a farmer from the directory to view their registered tea farms and recent observations.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="pb-3 border-b border-border">
                      <p className="text-sm font-bold text-text-primary">{selectedFarmer.displayName}</p>
                      <p className="text-xs text-muted">
                        {selectedFarmer.district || 'Uganda'} · {selectedFarmer.preferredLanguage || 'English'}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-text-secondary">Farms ({selectedFarmerFarms.length})</p>
                      {selectedFarmerFarms.length === 0 ? (
                        <p className="text-xs text-muted">No farms registered.</p>
                      ) : (
                        selectedFarmerFarms.map((farm) => (
                          <div key={farm.id} className="p-3 rounded-xl bg-background border border-border text-xs space-y-1">
                            <div className="flex justify-between font-bold text-text-primary">
                              <span>{farm.name}</span>
                              <span className="tabular-nums">{farm.acreage} ac</span>
                            </div>
                            <p className="text-muted">
                              {farm.district} {farm.subCounty ? `· ${farm.subCounty}` : ''}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="space-y-2 pt-2 border-t border-border">
                      <p className="text-xs font-semibold text-text-secondary">
                        Recent Observations ({selectedFarmerObservations.length})
                      </p>
                      {selectedFarmerObservations.length === 0 ? (
                        <p className="text-xs text-muted">No leaf scans recorded yet.</p>
                      ) : (
                        selectedFarmerObservations.slice(0, 4).map((obs) => (
                          <div key={obs.id} className="p-2.5 rounded-xl bg-background border border-border text-xs flex items-center justify-between gap-2">
                            <span className="font-semibold text-text-primary truncate">
                              {obs.diseaseName || 'Observation'}
                            </span>
                            <Badge variant={(obs.severity || 'Low').toLowerCase() as any}>
                              {obs.severity || 'Low'}
                            </Badge>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}

          {activeTab === 'cases' && (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-text-primary">Crop-Health Case Management</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={async () => {
                    const targets = filteredCases.filter((item) => item.notionPageId || item.notionSyncStatus === "synced");
                    if (targets.length === 0) {
                      setFeedback({ type: "error", message: "No linked Notion cases yet. Save or update a case first to create its Notion record." });
                      return;
                    }
                    let refreshed = 0;
                    for (const item of targets) {
                      const result = await refreshCaseFromNotion(item.id);
                      if (result.ok) refreshed += 1;
                    }
                    setFeedback({ type: refreshed ? "success" : "error", message: refreshed ? "Refreshed " + refreshed + " case(s) from Notion." : "No Notion case updates could be retrieved." });
                  }}>
                    <RefreshCw size={14} className="mr-1.5" /> Refresh from Notion
                  </Button>
                  <select
                    value={caseStatusFilter}
                    onChange={(e) => setCaseStatusFilter(e.target.value as any)}
                    className="min-h-[38px] bg-background border border-border rounded-xl px-3 text-xs font-semibold"
                  >
                    <option value="All">All Statuses</option>
                    <option value="Open">Open</option>
                    <option value="Assigned">Assigned</option>
                    <option value="Monitoring">Monitoring</option>
                    <option value="Resolved">Resolved</option>
                    <option value="Escalated">Escalated</option>
                  </select>
                </div>
              </div>

              {filteredCases.length === 0 ? (
                <p className="text-sm text-muted py-8 text-center">No crop-health cases match the current filter.</p>
              ) : (
                <div className="divide-y divide-border">
                  {filteredCases.map((item) => (
                    <div key={item.id} className="py-4 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-text-primary">{item.diseaseName || 'Observation'}</span>
                            <Badge variant={(item.severity || 'Low').toLowerCase() as any}>{item.severity || 'Low'}</Badge>
                            <Badge variant={item.status === 'Resolved' ? 'success' : 'neutral'}>{item.status || 'Open'}</Badge>
                          </div>
                          <p className="text-xs text-muted">
                            Farmer: {item.farmerName || 'Farmer'} · {item.farmName || item.district || 'Uganda'}
                          </p>
                          {item.agronomicNotes && editingCaseNotesId !== item.id && (
                            <p className="text-xs text-text-secondary max-w-2xl">{item.agronomicNotes}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (editingCaseNotesId === item.id) {
                                setEditingCaseNotesId(null);
                              } else {
                                setEditingCaseNotesId(item.id);
                                setCaseNotesDraft(item.agronomicNotes || '');
                              }
                            }}
                          >
                            {editingCaseNotesId === item.id ? 'Cancel Note' : item.agronomicNotes ? 'Edit Note' : 'Add Note'}
                          </Button>

                          <select
                            aria-label="Assign officer"
                            value={item.assignedOfficerId || ''}
                            onChange={(e) => {
                              const off = officers.find((o) => o.uid === e.target.value);
                              handleUpdateCase(item, {
                                assignedOfficerId: e.target.value,
                                assignedOfficerName: off?.displayName || 'Officer',
                                status: item.status === 'Open' ? 'Assigned' : item.status,
                              });
                            }}
                            className="min-h-[38px] bg-background border border-border rounded-xl px-2.5 text-xs font-semibold text-text-primary"
                          >
                            <option value="">Assign Officer...</option>
                            {officers.map((o) => (
                              <option key={o.uid} value={o.uid}>
                                {o.displayName}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label="Update case status"
                            value={item.status}
                            onChange={(e) =>
                              handleUpdateCase(item, { status: e.target.value as CaseStatus })
                            }
                            className="min-h-[38px] bg-background border border-border rounded-xl px-2.5 text-xs font-semibold text-text-primary"
                          >
                            <option value="Open">Open</option>
                            <option value="Assigned">Assigned</option>
                            <option value="Monitoring">Monitoring</option>
                            <option value="Resolved">Resolved</option>
                            <option value="Escalated">Escalated</option>
                          </select>
                        </div>
                      </div>

                      {editingCaseNotesId === item.id && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            value={caseNotesDraft}
                            onChange={(e) => setCaseNotesDraft(e.target.value)}
                            placeholder="Add agronomic notes, fungicide schedule, or block observations..."
                            className="flex-1 min-h-[38px] bg-background border border-border rounded-xl px-3 text-xs text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                          />
                          <Button
                            size="sm"
                            onClick={async () => {
                              await handleUpdateCase(item, { agronomicNotes: caseNotesDraft.trim() });
                              setEditingCaseNotesId(null);
                            }}
                          >
                            Save Note
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {activeTab === 'officers' && (
            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-text-primary">Field Officer Management</h2>
                <p className="text-xs text-muted">
                  Extension officers assigned to {currentOrg?.name} ({officers.length} active staff)
                </p>
              </div>

              <div className="divide-y divide-border">
                {members.length === 0 ? (
                  <p className="text-sm text-muted py-6 text-center">No members affiliated with this organisation yet.</p>
                ) : (
                  members.map((m) => {
                    const memberRole = m.role || 'farmer';
                    return (
                    <div key={m.uid} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-text-primary">{m.displayName || 'Member'}</p>
                        <p className="text-xs text-muted">
                          {m.email || 'No email'} · {m.district || 'Uganda'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={memberRole === 'farmer' ? 'neutral' : 'success'}>
                          {memberRole.replace(/_/g, ' ')}
                        </Badge>
                        {(profile.role === 'org_admin' || isSuperAdmin) &&
                          m.uid !== profile.uid &&
                          memberRole !== 'org_admin' &&
                          memberRole !== 'super_admin' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                handleToggleOfficerRole(
                                  m,
                                  memberRole === 'farmer' ? 'field_officer' : 'farmer'
                                )
                              }
                            >
                              {memberRole === 'farmer' ? 'Promote to Officer' : 'Set as Farmer'}
                            </Button>
                          )}
                      </div>
                    </div>
                    );
                  })
                )}
              </div>
            </Card>
          )}

          {activeTab === 'visits' && (
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-text-primary">Field Visit Records</h2>
                  <p className="text-xs text-muted">Agronomist and extension visit documentation</p>
                </div>
                <Button size="sm" onClick={() => setShowVisitModal(true)}>
                  <Plus size={16} />
                  <span>New Visit</span>
                </Button>
              </div>

              {visits.length === 0 ? (
                <p className="text-sm text-muted py-8 text-center">No field visits logged yet.</p>
              ) : (
                <div className="divide-y divide-border">
                  {visits.map((v) => (
                    <div key={v.id} className="py-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-bold text-text-primary">
                          {v.farmName} · <span className="font-medium text-text-secondary">{v.farmerName}</span>
                        </p>
                        <span className="text-xs font-semibold text-muted tabular-nums">{v.visitDate}</span>
                      </div>
                      <p className="text-xs text-text-secondary">
                        <span className="font-semibold text-text-primary">Findings:</span> {v.findings}
                      </p>
                      <p className="text-xs text-text-secondary">
                        <span className="font-semibold text-text-primary">Recommendations:</span> {v.recommendations}
                      </p>
                      <p className="text-[11px] text-muted">
                        Officer: {v.officerName} · Follow-up required: {v.followUpRequired ? 'Yes' : 'No'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {activeTab === 'followups' && (
            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-text-primary">Organisation Follow-up Queue</h2>
                <p className="text-xs text-muted">Track post-treatment progress across member farms</p>
              </div>
              {followUps.length === 0 ? (
                <p className="text-sm text-muted py-8 text-center">No follow-ups recorded.</p>
              ) : (
                <div className="divide-y divide-border">
                  {followUps.map((item) => (
                    <div key={item.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-text-primary">
                          {item.diseaseName || 'Observation'} · {item.farmerName || 'Farmer'}
                        </p>
                        <p className="text-xs text-muted tabular-nums">Due {item.dueDate}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            item.outcome === 'Resolved' || item.outcome === 'Improving'
                              ? 'success'
                              : item.outcome === 'Worsened' || item.outcome === 'Escalated'
                              ? 'danger'
                              : 'warning'
                          }
                        >
                          {item.outcome}
                        </Badge>
                        <select
                          aria-label="Update follow-up outcome"
                          value={item.outcome}
                          onChange={(e) => handleUpdateFollowUp(item, e.target.value as FollowUpOutcome)}
                          className="min-h-[36px] bg-background border border-border rounded-xl px-2.5 text-xs font-semibold"
                        >
                          <option value="Pending">Pending</option>
                          <option value="Improving">Improving</option>
                          <option value="Resolved">Resolved</option>
                          <option value="Worsened">Worsened</option>
                          <option value="Escalated">Escalated</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {activeTab === 'reports' && (
            <Card className="p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-text-primary">Reporting & Exports</h2>
                <p className="text-xs text-muted">
                  Export structured agronomy data for cooperative leadership and certification audits
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
                <Button variant="outline" onClick={handleExportCasesCsv}>
                  <Download size={16} />
                  <span>Cases CSV ({cases.length})</span>
                </Button>
                <Button variant="outline" onClick={handleExportVisitsCsv}>
                  <Download size={16} />
                  <span>Visits CSV ({visits.length})</span>
                </Button>
                <Button variant="outline" onClick={handleExportFarmersCsv}>
                  <Download size={16} />
                  <span>Farmers CSV ({farmers.length})</span>
                </Button>
                <Button onClick={() => window.print()}>
                  <Printer size={16} />
                  <span>Print / Save PDF</span>
                </Button>
              </div>

              {/* Printable Summary Preview */}
              <div className="border-t border-border pt-5 space-y-3">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="text-sm font-bold text-text-primary">
                      {currentOrg?.name} — Crop Health Summary
                    </h3>
                    <p className="text-xs text-muted">
                      Generated {new Date().toLocaleDateString('en-GB')} · {currentOrg?.district}, Uganda
                    </p>
                  </div>
                  <Sprout size={20} className="text-primary" />
                </div>
                <div className="grid grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-background border border-border">
                    <p className="text-muted">Farmers</p>
                    <p className="text-lg font-bold tabular-nums">{farmers.length}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-background border border-border">
                    <p className="text-muted">Acreage</p>
                    <p className="text-lg font-bold tabular-nums">{totalAcreage.toFixed(1)}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-background border border-border">
                    <p className="text-muted">Total Cases</p>
                    <p className="text-lg font-bold tabular-nums">{cases.length}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-background border border-border">
                    <p className="text-muted">Visits</p>
                    <p className="text-lg font-bold tabular-nums">{visits.length}</p>
                  </div>
                </div>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Log Field Visit Modal */}
      {showVisitModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="bg-surface border border-border rounded-t-3xl sm:rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">Record Field Visit</h3>
              <button
                type="button"
                onClick={() => setShowVisitModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-surface-muted text-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateVisit} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Farmer</label>
                <select
                  required
                  value={visitForm.farmerId}
                  onChange={(e) => setVisitForm({ ...visitForm, farmerId: e.target.value, farmId: '' })}
                  className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="">Select farmer...</option>
                  {farmers.map((f) => (
                    <option key={f.uid} value={f.uid}>
                      {f.displayName} ({f.district || 'Uganda'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Farm</label>
                <select
                  required
                  value={visitForm.farmId}
                  onChange={(e) => setVisitForm({ ...visitForm, farmId: e.target.value })}
                  className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="">Select farm...</option>
                  {farms
                    .filter((f) => !visitForm.farmerId || f.farmerId === visitForm.farmerId)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.acreage} ac)
                      </option>
                    ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Visit Date</label>
                <input
                  required
                  type="date"
                  value={visitForm.visitDate}
                  onChange={(e) => setVisitForm({ ...visitForm, visitDate: e.target.value })}
                  className="w-full min-h-[42px] bg-surface border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Field Findings</label>
                <textarea
                  required
                  rows={3}
                  value={visitForm.findings}
                  onChange={(e) => setVisitForm({ ...visitForm, findings: e.target.value })}
                  placeholder="Observed pest/disease incidence, canopy spacing, shade density..."
                  className="w-full bg-surface border border-border rounded-xl p-3 text-sm text-text-primary placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Recommendations</label>
                <textarea
                  required
                  rows={3}
                  value={visitForm.recommendations}
                  onChange={(e) => setVisitForm({ ...visitForm, recommendations: e.target.value })}
                  placeholder="Recommended pruning, sanitation, or input regimen..."
                  className="w-full bg-surface border border-border rounded-xl p-3 text-sm text-text-primary placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-text-primary cursor-pointer">
                <input
                  type="checkbox"
                  checked={visitForm.followUpRequired}
                  onChange={(e) => setVisitForm({ ...visitForm, followUpRequired: e.target.checked })}
                />
                <span>Schedule follow-up check</span>
              </label>
              <Button type="submit" fullWidth>
                Save Field Visit
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
