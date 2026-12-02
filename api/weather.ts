type ApiRequest = {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
};
type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const DISTRICTS: Record<string, { lat: number; lon: number }> = {
  Kabarole: { lat: 0.6617, lon: 30.2748 },
  Bushenyi: { lat: -0.5435, lon: 30.1972 },
  Buhweju: { lat: -0.3517, lon: 30.3547 },
  Mubende: { lat: 0.5585, lon: 31.3949 },
  Kanungu: { lat: -0.9575, lon: 29.7897 },
  Rukungiri: { lat: -0.8411, lon: 29.9419 },
  Hoima: { lat: 1.4331, lon: 31.3524 },
  Kyotera: { lat: -0.6353, lon: 31.5456 },
  Mukono: { lat: 0.3533, lon: 32.7553 },
  Buikwe: { lat: 0.3144, lon: 33.0056 },
  Wakiso: { lat: 0.4044, lon: 32.4594 },
  Kyenjojo: { lat: 0.6197, lon: 30.6214 },
};

const cache = new Map<string, { expiresAt: number; data: Record<string, unknown> }>();

function weatherLabel(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code <= 3) return 'Partly Cloudy';
  if (code <= 48) return 'Mist';
  if (code <= 67) return 'Light Rain';
  if (code <= 82) return 'Rain Showers';
  return 'Thunderstorms';
}

async function getJson(url: string, headers: Record<string, string> = {}, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) {
      console.warn('[weather-api] provider returned', response.status, new URL(url).hostname);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn('[weather-api] provider request failed', new URL(url).hostname, error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const districtValue = req.query?.district;
  const district = typeof districtValue === 'string' ? districtValue : 'Kabarole';
  const fallback = DISTRICTS[district] || DISTRICTS.Kabarole;
  const latValue = Number(req.query?.lat);
  const lonValue = Number(req.query?.lon);
  const hasGps = Number.isFinite(latValue) && Number.isFinite(lonValue) &&
    latValue >= -90 && latValue <= 90 && lonValue >= -180 && lonValue <= 180 &&
    req.query?.lat !== undefined && req.query?.lon !== undefined;
  const lat = hasGps ? latValue : fallback.lat;
  const lon = hasGps ? lonValue : fallback.lon;
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return res.status(200).json(cached.data);

  const openMeteoUrl = new URL('https://api.open-meteo.com/v1/forecast');
  openMeteoUrl.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,precipitation',
    hourly: 'soil_moisture_1_to_3cm,soil_temperature_0cm',
    forecast_days: '1',
    timezone: 'auto',
  }).toString();

  const soilUrl = new URL('https://pixelgust.com/v1/soil');
  soilUrl.search = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    property: 'phh2o,nitrogen',
    depth: '0-5cm,5-15cm',
  }).toString();

  const pixelGustHeaders: Record<string, string> = { Accept: 'application/json' };
  if (process.env.PIXELGUST_API_KEY) pixelGustHeaders['X-API-Key'] = process.env.PIXELGUST_API_KEY;

  const [meteo, soil] = await Promise.all([
    getJson(openMeteoUrl.toString()),
    getJson(soilUrl.toString(), pixelGustHeaders),
  ]);

  const current = meteo?.current;
  if (!current || typeof current.temperature_2m !== 'number' ||
      typeof current.relative_humidity_2m !== 'number') {
    return res.status(502).json({
      error: 'Weather provider did not return current conditions. Please retry shortly.',
      provider: 'Open-Meteo',
    });
  }

  const hourlyTimes: string[] = Array.isArray(meteo.hourly?.time) ? meteo.hourly.time : [];
  const currentHour = typeof current.time === 'string' ? current.time.slice(0, 13) : '';
  const match = currentHour ? hourlyTimes.findIndex((value) => value.startsWith(currentHour)) : 0;
  const hourIndex = match >= 0 ? match : 0;
  const moistureRaw = meteo.hourly?.soil_moisture_1_to_3cm?.[hourIndex];
  const soilTempRaw = meteo.hourly?.soil_temperature_0cm?.[hourIndex];

  const soilData = soil?.soil || {};
  const rawPh = soilData.phh2o?.['0-5cm'] ?? soilData.phh2o?.['5-15cm'];
  const rawNitrogen = soilData.nitrogen?.['0-5cm'] ?? soilData.nitrogen?.['5-15cm'];

  const tempC = Math.round(current.temperature_2m * 10) / 10;
  const humidity = Math.round(current.relative_humidity_2m);
  const condition = weatherLabel(Number(current.weather_code ?? 1));
  const precipitation = typeof current.precipitation === 'number'
    ? Math.round(current.precipitation * 10) / 10 : undefined;

  const result: Record<string, unknown> = {
    tempC,
    humidity,
    windKph: typeof current.wind_speed_10m === 'number' ? Math.round(current.wind_speed_10m) : 0,
    condition,
    location: hasGps ? `${lat.toFixed(3)}°, ${lon.toFixed(3)}°` : `${district}, Uganda`,
    advice: humidity >= 85
      ? 'High humidity: inspect shaded tea blocks for fungal lesions and improve airflow.'
      : tempC >= 29
        ? 'Warm conditions: prioritize morning plucking and check young tea mulch.'
        : 'Use current field conditions to guide plucking, weeding and crop monitoring.',
    updatedAt: new Date().toISOString(),
    locationSource: hasGps ? 'gps' : 'district',
    dataSource: 'Open-Meteo forecast model',
  };

  if (typeof moistureRaw === 'number') {
    result.soilMoisturePct = Math.max(0, Math.min(100, Math.round(moistureRaw * 100)));
  }
  if (typeof soilTempRaw === 'number') result.soilTempC = Math.round(soilTempRaw * 10) / 10;
  if (precipitation !== undefined) result.precipitationMm = precipitation;
  if (typeof meteo.elevation === 'number') result.elevationM = Math.round(meteo.elevation);

  if (typeof rawPh === 'number' && rawPh > 0 && rawPh <= 14) {
    result.soilPh = Math.round(rawPh * 10) / 10;
  }
  if (typeof rawNitrogen === 'number' && rawNitrogen >= 0) {
    result.soilNitrogenGkg = Math.round(rawNitrogen * 100) / 100;
    result.nitrogenLevel = rawNitrogen < 1.5 ? 'Low' : rawNitrogen <= 3 ? 'Good' : 'Optimal';
  }
  if (soil?.pixel?.distance_m !== undefined) result.soilPixelDistanceM = soil.pixel.distance_m;
  if (soil?.source?.provider) result.soilDataSource = soil.source.provider;

  cache.set(cacheKey, { data: result, expiresAt: Date.now() + 5 * 60 * 1000 });
  return res.status(200).json(result);
}
