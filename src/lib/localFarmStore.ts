import { Farm } from '../types/agritech';

const FARMS_KEY = 'chaiq.local.farms';
const READINGS_KEY = 'chaiq.local.environmentalReadings';
const EVENT_NAME = 'chaiq-local-farms-updated';

const notify = () => window.dispatchEvent(new CustomEvent(EVENT_NAME));

export function getLocalFarms(): Farm[] {
  try {
    const raw = localStorage.getItem(FARMS_KEY);
    return raw ? JSON.parse(raw) as Farm[] : [];
  } catch { return []; }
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
  notify();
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
  try { return JSON.parse(localStorage.getItem(`${READINGS_KEY}.${farmId}`) || '[]'); }
  catch { return []; }
}

export function localFarmEventName(): string { return EVENT_NAME; }
