import { auth } from './firebase';
import { WeatherData } from '../types/agritech';

export async function fetchLiveWeather(
  district: string = 'Kabarole',
  coords?: { lat: number; lon: number } | null
): Promise<WeatherData | null> {
  try {
    const user = auth.currentUser;
    if (!user) return null;
    const token = await user.getIdToken();

    const params = new URLSearchParams({ district });
    if (coords) {
      params.set('lat', String(coords.lat));
      params.set('lon', String(coords.lon));
    }

    const resp = await fetch(`/api/weather?${params.toString()}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as WeatherData;
  } catch (error) {
    console.warn('Weather fetch error:', error);
    return null;
  }
}
