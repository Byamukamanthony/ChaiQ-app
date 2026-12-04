import {
  CropObservation,
  Farm,
  FarmPlot,
  FollowUpOutcome,
  FollowUpRecord,
  ObservationStatus,
} from '../types/agritech';

const FARMS_KEY = 'chaiq.local.farms';
const PLOTS_KEY = 'chaiq.local.plots';
const READINGS_KEY = 'chaiq.local.environmentalReadings';
const OBSERVATIONS_KEY = 'chaiq.local.observations';
const FOLLOWUPS_KEY = 'chaiq.local.followUps';
const EVENT_NAME = 'chaiq-local-farms-updated';

const notify = () => window.dispatchEvent(new CustomEvent(EVENT_NAME));

export function getLocalFarms(): Farm[] {
  try {
    const raw = localStorage.getItem(FARMS_KEY);
    return raw ? (JSON.parse(raw) as Farm[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalFarm(farm: Farm): void {
  const farms = getLocalFarms();
  const index = farms.findIndex((item) => item.id === farm.id);
  if (index >= 0) farms[index] = farm;
  else farms.unshift(farm);
  localStorage.setItem(FARMS_KEY, JSON.stringify(farms));
  notify();
}

export function deleteLocalFarm(farmId: string): void {
  localStorage.setItem(FARMS_KEY, JSON.stringify(getLocalFarms().filter((farm) => farm.id !== farmId)));
  localStorage.removeItem(`${READINGS_KEY}.${farmId}`);
  const allPlots = getAllLocalPlots();
  delete allPlots[farmId];
  localStorage.setItem(PLOTS_KEY, JSON.stringify(allPlots));
  notify();
}

export function getAllLocalPlots(): Record<string, FarmPlot[]> {
  try {
    const raw = localStorage.getItem(PLOTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, FarmPlot[]>) : {};
  } catch {
    return {};
  }
}

export function saveLocalPlot(farmId: string, plot: FarmPlot): void {
  const all = getAllLocalPlots();
  const existing = Array.isArray(all[farmId]) ? all[farmId] : [];
  const idx = existing.findIndex((p) => p.id === plot.id);
  if (idx >= 0) existing[idx] = plot;
  else existing.unshift(plot);
  all[farmId] = existing;
  localStorage.setItem(PLOTS_KEY, JSON.stringify(all));
  notify();
}

export function deleteLocalPlot(farmId: string, plotId: string): void {
  const all = getAllLocalPlots();
  if (Array.isArray(all[farmId])) {
    all[farmId] = all[farmId].filter((p) => p.id !== plotId);
    localStorage.setItem(PLOTS_KEY, JSON.stringify(all));
    notify();
  }
}

export function saveLocalEnvironmentalReading(farmId: string, values: Record<string, unknown>): void {
  const farms = getLocalFarms();
  const farm = farms.find((item) => item.id === farmId);
  if (!farm) throw new Error('Farm not found in this browser. Register the farm again.');
  const recordedAt = new Date().toISOString();
  const updated = { ...farm, ...values, updatedAt: recordedAt } as Farm;
  saveLocalFarm(updated);
  const key = `${READINGS_KEY}.${farmId}`;
  const history = JSON.parse(localStorage.getItem(key) || '[]') as Array<Record<string, unknown>>;
  history.unshift({ ...values, id: `${Date.now()}`, createdAt: recordedAt, source: 'manual' });
  localStorage.setItem(key, JSON.stringify(history.slice(0, 100)));
}

export function getLocalEnvironmentalReadings(farmId: string) {
  try {
    return JSON.parse(localStorage.getItem(`${READINGS_KEY}.${farmId}`) || '[]');
  } catch {
    return [];
  }
}

export function getLocalObservations(): CropObservation[] {
  try {
    const raw = localStorage.getItem(OBSERVATIONS_KEY);
    return raw ? (JSON.parse(raw) as CropObservation[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalObservation(obs: CropObservation): void {
  const list = getLocalObservations();
  const idx = list.findIndex((item) => item.id === obs.id);
  if (idx >= 0) list[idx] = obs;
  else list.unshift(obs);
  // Keep latest 30 local scans with compact image budget to avoid localStorage quota overflow
  const trimmed = list.slice(0, 30);
  try {
    localStorage.setItem(OBSERVATIONS_KEY, JSON.stringify(trimmed));
  } catch {
    // Strip oldest thumbnails if quota is tight
    const compact = trimmed.map((item, i) =>
      i > 4 ? { ...item, imageDataUrl: undefined } : item
    );
    try {
      localStorage.setItem(OBSERVATIONS_KEY, JSON.stringify(compact));
    } catch {
      // Ignore if browser storage is full
    }
  }
  notify();
}

export function getLocalFollowUps(): FollowUpRecord[] {
  try {
    const raw = localStorage.getItem(FOLLOWUPS_KEY);
    return raw ? (JSON.parse(raw) as FollowUpRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalFollowUp(followUp: FollowUpRecord): void {
  const list = getLocalFollowUps();
  const idx = list.findIndex((item) => item.id === followUp.id);
  if (idx >= 0) list[idx] = followUp;
  else list.unshift(followUp);
  localStorage.setItem(FOLLOWUPS_KEY, JSON.stringify(list.slice(0, 40)));
  notify();
}

export function updateLocalFollowUpOutcome(
  followUpId: string,
  observationId: string,
  outcome: FollowUpOutcome
): void {
  const followUps = getLocalFollowUps();
  const idx = followUps.findIndex((item) => item.id === followUpId);
  if (idx >= 0) {
    followUps[idx] = {
      ...followUps[idx],
      outcome,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(FOLLOWUPS_KEY, JSON.stringify(followUps));
  }
  if (outcome === 'Resolved' || outcome === 'Escalated') {
    const observations = getLocalObservations();
    const obsIdx = observations.findIndex((o) => o.id === observationId);
    if (obsIdx >= 0) {
      observations[obsIdx] = {
        ...observations[obsIdx],
        status: outcome as ObservationStatus,
      };
      localStorage.setItem(OBSERVATIONS_KEY, JSON.stringify(observations));
    }
  }
  notify();
}

export function localFarmEventName(): string {
  return EVENT_NAME;
}
