import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Lightbulb,
} from 'lucide-react';
import {
  AlertItem,
  CropObservation,
  Farm,
  FollowUpOutcome,
  FollowUpRecord,
  WeatherData,
} from '../../types/agritech';
import {
  db,
  doc,
  updateDoc,
  Timestamp,
  handleFirestoreError,
  formatFriendlyFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { updateLocalFollowUpOutcome } from '../../lib/localFarmStore';
import Card from '../Card';
import Badge from '../Badge';
import Button from '../Button';
import Chip from '../Chip';

interface FarmerAnalyticsViewProps {
  farms?: Farm[];
  observations: CropObservation[];
  followUps: FollowUpRecord[];
  alerts: AlertItem[];
  weather?: WeatherData | null;
  onOpenObservation: (obs: CropObservation) => void;
  onNavigateAlerts: () => void;
  onNavigateEditSoil?: () => void;
  onStartScan: () => void;
}

export default function FarmerAnalyticsView({
  farms = [],
  observations,
  followUps,
  alerts,
  weather = null,
  onOpenObservation,
  onNavigateAlerts,
  onNavigateEditSoil,
  onStartScan,
}: FarmerAnalyticsViewProps) {
  const [historyFilter, setHistoryFilter] = useState<'All' | 'High' | 'Medium' | 'Low'>('All');
  const [updatingFollowUpId, setUpdatingFollowUpId] = useState<string | null>(null);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(6);

  const primaryFarm = farms[0];
  const baseHealth = primaryFarm?.healthScore;
  const hasTrendData = observations.length > 0 || baseHealth !== undefined;

  const weeklySeries = useMemo(() => {
    const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const now = new Date();
    const fallbackAnchor = baseHealth ?? 75;
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(now.getDate() - (6 - i));
      const dayLabel = labels[(d.getDay() + 6) % 7];
      return {
        label: dayLabel,
        fullDate: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        dateKey: d.toDateString(),
        score: fallbackAnchor,
        totalObsScore: 0,
        count: 0,
      };
    });

    observations.forEach((obs) => {
      if (!obs.createdAt) return;
      const dt = typeof obs.createdAt.toDate === 'function' ? obs.createdAt.toDate() : new Date(obs.createdAt);
      const idx = days.findIndex((d) => d.dateKey === dt.toDateString());
      if (idx !== -1) {
        days[idx].count += 1;
        const obsScore = obs.severity === 'Low' ? 92 : obs.severity === 'Medium' ? 65 : 38;
        days[idx].totalObsScore += obsScore;
      }
    });

    return days.map((d) => ({
      ...d,
      score:
        d.count > 0
          ? Math.round(d.totalObsScore / d.count)
          : baseHealth !== undefined
          ? baseHealth
          : 75,
    }));
  }, [observations, baseHealth]);

  const chartPoints = useMemo(() => {
    const width = 300;
    const height = 80;
    const padX = 10;
    const padY = 14;
    return weeklySeries.map((pt, i) => {
      const x = padX + (i / (weeklySeries.length - 1)) * width;
      const y = padY + ((100 - pt.score) / 65) * height;
      return { x, y, ...pt };
    });
  }, [weeklySeries]);

  const pathD = useMemo(() => {
    if (chartPoints.length === 0) return '';
    return chartPoints
      .map((p, i) => (i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`))
      .join(' ');
  }, [chartPoints]);

  const areaD = useMemo(() => {
    if (chartPoints.length === 0) return '';
    const last = chartPoints[chartPoints.length - 1];
    const first = chartPoints[0];
    return `${pathD} L ${last.x} 106 L ${first.x} 106 Z`;
  }, [pathD, chartPoints]);

  const topAlert = alerts[0];
  const filteredObservations = observations.filter(
    (o) => historyFilter === 'All' || o.severity === historyFilter
  );

  const healthyCount = observations.filter(
    (o) => (o.diseaseName || '').toLowerCase().includes('healthy') || o.severity === 'Low'
  ).length;
  const healthPct: number | null =
    observations.length > 0
      ? Math.round((healthyCount / observations.length) * 100)
      : baseHealth ?? null;

  const hasFarmNitrogen = Boolean(primaryFarm?.nitrogenLevel);
  const hasFarmPh = primaryFarm?.soilPh !== undefined;
  const hasFarmMoisture = primaryFarm?.soilMoisture !== undefined;

  const nitrogenStatus = primaryFarm?.nitrogenLevel ?? weather?.nitrogenLevel;
  const soilPh = primaryFarm?.soilPh ?? weather?.soilPh;
  const soilMoisture = primaryFarm?.soilMoisture ?? weather?.soilMoisturePct;
  const pendingFollowUpsCount = followUps.filter((f) => f.outcome === 'Pending').length;

  const insightCopy =
    soilMoisture !== undefined && soilMoisture < 35
      ? `Soil moisture on ${primaryFarm?.name || 'your farm'} is at ${soilMoisture}%. Prioritize mulching young tea rows and early morning irrigation.`
      : soilPh !== undefined && (soilPh < 4.5 || soilPh > 5.8)
      ? `Soil pH (${soilPh}) is outside the ideal 4.5–5.8 tea range. Plan a soil amendment review with your extension officer.`
      : pendingFollowUpsCount > 0
      ? `${pendingFollowUpsCount} post-treatment follow-up check(s) pending. Record field recovery outcomes below to keep plot health accurate.`
      : observations.length > 0
      ? `Based on ${observations.length} recorded leaf scan(s), continue weekly canopy checks on shaded plots and log follow-up recovery.`
      : 'Register your farm soil readings or run a ChaiQ leaf scan to unlock live crop-health insights.';

  const activeDay = chartPoints[selectedDayIndex] || chartPoints[chartPoints.length - 1];

  const handleFollowUpOutcome = async (item: FollowUpRecord, outcome: FollowUpOutcome) => {
    setUpdatingFollowUpId(item.id);
    setFollowUpError(null);
    try {
      if (item.id.startsWith('local-')) {
        updateLocalFollowUpOutcome(item.id, item.observationId, outcome);
        return;
      }
      const followUpPath = `followUps/${item.id}`;
      try {
        await updateDoc(doc(db, 'followUps', item.id), {
          outcome,
          updatedAt: Timestamp.now(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, followUpPath);
      }
      if ((outcome === 'Resolved' || outcome === 'Escalated') && item.observationId) {
        const obsPath = `observations/${item.observationId}`;
        try {
          await updateDoc(doc(db, 'observations', item.observationId), {
            status: outcome,
          });
        } catch (obsErr: any) {
          if (obsErr?.code !== 'not-found') {
            handleFirestoreError(obsErr, OperationType.UPDATE, obsPath);
          }
        }
      }
    } catch (err: any) {
      setFollowUpError(formatFriendlyFirestoreError(err, 'Unable to update follow-up status.'));
    } finally {
      setUpdatingFollowUpId(null);
    }
  };

  return (
    <div className="space-y-5 pb-28 md:pb-10">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-muted">Field Analytics</p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">Crop Health</h1>
        </div>
        <button
          type="button"
          aria-label="View alerts"
          onClick={onNavigateAlerts}
          className="w-11 h-11 rounded-full bg-surface flex items-center justify-center text-text-primary hover:bg-surface-muted relative cursor-pointer"
        >
          <Bell size={19} />
          {alerts.length > 0 && (
            <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-danger" />
          )}
        </button>
      </div>

      {/* Canopy Health Trend Card */}
      <Card className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-text-primary">Canopy Health Trend</h2>
            <p className="text-xs text-muted tabular-nums">
              {hasTrendData && activeDay
                ? `${activeDay.fullDate} · ${activeDay.score}% score (${activeDay.count} scan${activeDay.count === 1 ? '' : 's'})`
                : 'Last 7 days'}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-lg font-bold text-primary tabular-nums">
              {healthPct !== null ? `${healthPct}%` : '--'}
            </p>
            <p className="text-[11px] text-muted tabular-nums">{observations.length} scans</p>
          </div>
        </div>

        {hasTrendData ? (
          <div className="w-full overflow-hidden">
            <svg viewBox="0 0 320 112" className="w-full h-32">
              <defs>
                <linearGradient id="chaiqCurveFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#BAEC34" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#BAEC34" stopOpacity="0.01" />
                </linearGradient>
              </defs>
              <path d={areaD} fill="url(#chaiqCurveFill)" />
              <path d={pathD} fill="none" stroke="var(--brand-secondary)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              {chartPoints.map((p, idx) => (
                <circle
                  key={idx}
                  cx={p.x}
                  cy={p.y}
                  r={selectedDayIndex === idx ? 5 : 3.5}
                  onClick={() => setSelectedDayIndex(idx)}
                  className={selectedDayIndex === idx ? 'fill-lime cursor-pointer' : 'fill-surface cursor-pointer'}
                  stroke="var(--brand-secondary)"
                  strokeWidth="2"
                />
              ))}
            </svg>
            <div className="grid grid-cols-7 text-center text-[11px] font-medium pt-1">
              {weeklySeries.map((d, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedDayIndex(i)}
                  className={`py-1 rounded-full cursor-pointer transition-colors ${
                    selectedDayIndex === i
                      ? 'text-[#111312] font-bold bg-lime'
                      : 'text-muted hover:text-text-primary'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-background p-5 text-center space-y-2.5">
            <p className="text-xs text-muted">
              No leaf scans or farm health scores recorded yet. Scan a tea leaf to begin live tracking.
            </p>
            <Button size="sm" onClick={onStartScan}>
              Start Leaf Scan
            </Button>
          </div>
        )}
      </Card>

      {/* Regional Advisory Banner (Live Firestore Alerts Only) */}
      {topAlert ? (
        <div className="rounded-[24px] bg-amber-500/10 dark:bg-amber-950/35 p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#B45309] dark:text-amber-300 min-w-0">
              <AlertTriangle size={17} className="shrink-0" />
              <span className="text-sm font-bold truncate">{topAlert.title}</span>
            </div>
            <Badge
              variant={
                topAlert.type === 'danger'
                  ? 'danger'
                  : topAlert.type === 'warning'
                  ? 'warning'
                  : 'info'
              }
            >
              {topAlert.category || topAlert.type}
            </Badge>
          </div>
          <p className="text-xs text-[#78350F] dark:text-amber-200/90 leading-relaxed">
            {topAlert.message}
          </p>
          <button
            type="button"
            onClick={onNavigateAlerts}
            className="text-xs font-semibold text-[#B45309] dark:text-amber-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>View All Alerts ({alerts.length})</span>
            <ChevronRight size={14} />
          </button>
        </div>
      ) : (
        <Card className="p-5 flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-bold text-text-primary">Regional Advisories</p>
            <p className="text-xs text-muted">No active pest or weather advisories posted right now.</p>
          </div>
          <button
            type="button"
            onClick={onNavigateAlerts}
            className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <span>Open Alerts</span>
            <ChevronRight size={14} />
          </button>
        </Card>
      )}

      {/* Soil Composition 3-column card */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-text-primary">Soil & Canopy Baseline</h2>
            <span className="text-xs text-muted">
              {primaryFarm
                ? primaryFarm.name
                : weather?.location
                ? `Live area baseline · ${weather.location}`
                : 'No farm registered yet'}
            </span>
          </div>
          {onNavigateEditSoil && (
            <button
              type="button"
              onClick={onNavigateEditSoil}
              className="min-h-[34px] px-2.5 text-xs font-semibold text-primary hover:underline cursor-pointer"
            >
              {primaryFarm ? 'Update Soil' : 'Add Farm'}
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-2xl bg-background p-3.5 space-y-1.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
              N
            </span>
            <p className="text-sm font-bold text-text-primary">
              {nitrogenStatus || '--'}
              {!hasFarmNitrogen && weather?.soilNitrogenGkg !== undefined && (
                <span className="block text-[10px] font-medium text-muted tabular-nums">
                  {weather.soilNitrogenGkg} g/kg
                </span>
              )}
            </p>
            <p className="text-[11px] font-semibold text-muted">
              {nitrogenStatus
                ? `${nitrogenStatus === 'Low' ? 'Apply NPK' : 'Healthy'}${!hasFarmNitrogen ? ' · Area' : ''}`
                : 'Not logged'}
            </p>
          </div>
          <div className="rounded-2xl bg-background p-3.5 space-y-1.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-bold">
              pH
            </span>
            <p className="text-sm font-bold text-text-primary tabular-nums">
              {soilPh !== undefined ? soilPh : '--'}
            </p>
            <p className="text-[11px] font-semibold text-muted">
              {soilPh !== undefined
                ? `${soilPh >= 4.5 && soilPh <= 5.8 ? 'Optimal' : 'Check Lime'}${!hasFarmPh ? ' · Area' : ''}`
                : 'Not logged'}
            </p>
          </div>
          <div className="rounded-2xl bg-background p-3.5 space-y-1.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
              H2O
            </span>
            <p className="text-sm font-bold text-text-primary tabular-nums">
              {soilMoisture !== undefined ? `${soilMoisture}%` : '--'}
            </p>
            <p className="text-[11px] font-semibold text-muted">
              {soilMoisture !== undefined
                ? `${soilMoisture < 35 ? 'Low Level' : 'Good'}${!hasFarmMoisture ? ' · Area' : ''}`
                : 'Not logged'}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {([
            ['Air temperature', primaryFarm?.airTempC ?? weather?.tempC, '°C'],
            ['Soil temperature', primaryFarm?.soilTempC ?? weather?.soilTempC, '°C'],
            ['Relative humidity', primaryFarm?.humidityPct ?? weather?.humidity, '%'],
            ['Rainfall', primaryFarm?.rainfallMm ?? weather?.precipitationMm, ' mm'],
          ] as const).map(([label, value, unit]) => (
            <div key={label} className="rounded-2xl bg-background p-3.5 space-y-1">
              <p className="text-[11px] font-semibold text-muted">{label}</p>
              <p className="text-lg font-bold text-text-primary tabular-nums">
                {value !== undefined ? `${value}${unit}` : '--'}
              </p>
              <p className="text-[10px] text-muted">{value !== undefined ? (primaryFarm && (label === 'Air temperature' ? primaryFarm.airTempC : label === 'Soil temperature' ? primaryFarm.soilTempC : label === 'Relative humidity' ? primaryFarm.humidityPct : primaryFarm.rainfallMm) !== undefined ? 'Farm reading' : 'Live area estimate') : 'Unavailable'}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* Tea Botanical Insight Callout */}
      <div className="rounded-[28px] bg-[#111312] text-white p-5 flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-full bg-lime text-[#111312] flex items-center justify-center shrink-0">
          <Lightbulb size={19} strokeWidth={2.2} />
        </div>
        <div className="space-y-1 min-w-0">
          <span className="text-xs font-bold text-lime block">Insight</span>
          <p className="text-xs text-white/80 leading-relaxed">{insightCopy}</p>
        </div>
      </div>

      {/* Follow-up Tracking Section */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-text-primary">Follow-up Tracking</h2>
            <p className="text-xs text-muted">Update post-treatment recovery status</p>
          </div>
          <span className="text-xs font-semibold text-primary tabular-nums">
            {pendingFollowUpsCount} pending
          </span>
        </div>

        {followUpError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800/70 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{followUpError}</span>
          </div>
        )}

        {followUps.length === 0 ? (
          <p className="text-xs text-muted py-3">
            No follow-ups scheduled yet. Medium and High severity scans automatically schedule a follow-up check.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {followUps.slice(0, 8).map((item) => (
              <div key={item.id} className="py-3 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-text-primary">{item.diseaseName || 'Observation Check'}</p>
                    <p className="text-xs text-muted inline-flex items-center gap-1">
                      <Calendar size={12} />
                      <span className="tabular-nums">Due {item.dueDate}</span>
                    </p>
                  </div>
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
                </div>

                {item.outcome === 'Pending' && (
                  <div className="flex flex-wrap gap-2">
                    {(['Improving', 'Resolved', 'Worsened', 'Escalated'] as FollowUpOutcome[]).map((outcome) => (
                      <button
                        key={outcome}
                        type="button"
                        disabled={updatingFollowUpId === item.id}
                        onClick={() => handleFollowUpOutcome(item, outcome)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-surface-muted text-xs font-semibold text-text-primary cursor-pointer"
                      >
                        {outcome}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Diagnosis History */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-text-primary">Diagnosis History</h2>
            <p className="text-xs text-muted">Tap any scan to review the full treatment plan</p>
          </div>
          <div className="flex items-center gap-1.5">
            {(['All', 'High', 'Medium', 'Low'] as const).map((sev) => (
              <Chip key={sev} active={historyFilter === sev} onClick={() => setHistoryFilter(sev)}>
                {sev}
              </Chip>
            ))}
          </div>
        </div>

        {filteredObservations.length === 0 ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-sm font-semibold text-text-primary">No diagnosis records match this filter</p>
            <Button size="sm" onClick={onStartScan}>
              Start Leaf Scan
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredObservations.map((obs) => {
              const dt =
                obs.createdAt && typeof obs.createdAt.toDate === 'function'
                  ? obs.createdAt.toDate().toLocaleDateString('en-GB', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })
                  : obs.createdAt
                  ? new Date(obs.createdAt).toLocaleDateString('en-GB', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })
                  : 'Recent';
              return (
                <button
                  key={obs.id}
                  type="button"
                  onClick={() => onOpenObservation(obs)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-background/70 rounded-xl px-2 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {(obs.imageUrl || obs.imageDataUrl) ? (
                      <img
                        src={obs.imageUrl || obs.imageDataUrl}
                        alt={obs.diseaseName}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-xl object-cover border border-border shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-accent text-primary flex items-center justify-center shrink-0">
                        <CheckCircle2 size={18} />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-text-primary truncate">{obs.diseaseName || 'Observation'}</p>
                      <p className="text-xs text-muted truncate">
                        {obs.farmName || obs.district || 'Uganda'} · {dt} ·{' '}
                        <span className="tabular-nums">{obs.confidence ?? '--'}%</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={(obs.severity || 'Low').toLowerCase() as any}>{obs.severity || 'Low'}</Badge>
                    <ChevronRight size={16} className="text-muted" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
