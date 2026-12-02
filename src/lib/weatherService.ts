import { WeatherData } from '../types/agritech';

// Weather and gridded environmental estimates are public data; do not block
// guest farmers behind Firebase authentication.
export async function fetchLiveWeather(
  district: string = 'Kabarole',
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
