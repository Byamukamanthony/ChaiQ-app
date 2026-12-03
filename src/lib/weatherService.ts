import { WeatherData } from '../types/agritech';

export interface IpLocationResult {
  lat: number;
  lon: number;
  city?: string;
  country?: string;
}

export async function detectIpLocation(): Promise<IpLocationResult | null> {
  const fetchWithTimeout = async (url: string, ms = 2500) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      if (!resp.ok) return null;
      return await resp.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const geojs = await fetchWithTimeout('https://get.geojs.io/v1/ip/geo.json');
  if (geojs) {
    const lat = Number(geojs.latitude);
    const lon = Number(geojs.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return {
        lat,
        lon,
        city: typeof geojs.city === 'string' ? geojs.city : undefined,
        country: typeof geojs.country === 'string' ? geojs.country : undefined,
      };
    }
  }

  const ipwho = await fetchWithTimeout('https://ipwho.is/');
  if (ipwho && ipwho.success !== false) {
    const lat = Number(ipwho.latitude);
    const lon = Number(ipwho.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return {
        lat,
        lon,
        city: typeof ipwho.city === 'string' ? ipwho.city : undefined,
        country: typeof ipwho.country === 'string' ? ipwho.country : undefined,
      };
    }
  }

  return null;
}

// Weather and gridded environmental estimates are public data; do not block
// guest farmers behind Firebase authentication.
export async function fetchLiveWeather(
  district: string = 'Kampala',
  coords?: { lat: number; lon: number } | null
): Promise<WeatherData | null> {
  try {
    const params = new URLSearchParams({ district });
    if (coords) {
      params.set('lat', String(coords.lat));
      params.set('lon', String(coords.lon));
    }

    const resp = await fetch(`/api/weather?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      console.warn('Weather API returned', resp.status);
      return null;
    }
    return (await resp.json()) as WeatherData;
  } catch (error) {
    console.warn('Weather fetch error:', error);
    return null;
  }
}
