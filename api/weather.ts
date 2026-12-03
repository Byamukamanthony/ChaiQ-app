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
  Kampala: { lat: 0.3476, lon: 32.5825 },
  Kabarole: { lat: 0.6617, lon: 30.2748 },
  'Fort Portal': { lat: 0.6617, lon: 30.2748 },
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
  Entebbe: { lat: 0.0512, lon: 32.4637 },
  Jinja: { lat: 0.4479, lon: 33.2026 },
  Mbarara: { lat: -0.6072, lon: 30.6545 },
  Mitooma: { lat: -0.6308, lon: 30.0469 },
  Kasese: { lat: 0.1833, lon: 30.0833 },
  Mityana: { lat: 0.4175, lon: 32.0228 },
  Kiboga: { lat: 0.9167, lon: 31.7667 },
};

function findNearestDistrict(lat: number, lon: number): string | null {
  if (lat < -1.6 || lat > 4.3 || lon < 29.5 || lon > 35.1) return null;
  let best: string | null = null;
  let bestDist = Infinity;
  for (const [name, c] of Object.entries(DISTRICTS)) {
    const d = (c.lat - lat) ** 2 + (c.lon - lon) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return best;
}

const cache = new Map<string, { expiresAt: number; data: Record<string, unknown> }>();
const soilCache = new Map<
  string,
  { ph: number; nGkg: number; nLevel: 'Low' | 'Good' | 'Optimal'; distanceM?: number; provider?: string; expiresAt: number }
>();
let pixelGustCooldownUntil = 0;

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
  const hostname = new URL(url).hostname;
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (response.status === 429 && hostname.includes('pixelgust.com')) {
      pixelGustCooldownUntil = Date.now() + 65 * 1000;
      return null;
    }
    if (!response.ok) {
      console.warn('[weather-api] provider returned', response.status, hostname);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn('[weather-api] provider request failed', hostname, error);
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
  const district = typeof districtValue === 'string' ? districtValue : 'Kampala';
  const fallback = DISTRICTS[district] || DISTRICTS.Kampala;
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

  const soilGridKey = `grid:${lat.toFixed(1)},${lon.toFixed(1)}`;
  const preNearestDistrict = !hasGps
    ? district
    : findNearestDistrict(lat, lon) || district;
  const preCachedSoil = soilCache.get(soilGridKey) || soilCache.get(`dist:${preNearestDistrict}`);
  const hasValidPreCachedSoil = Boolean(preCachedSoil && preCachedSoil.expiresAt > Date.now());
  const skipSoilFetch = hasValidPreCachedSoil || Date.now() < pixelGustCooldownUntil;

  const [meteo, soil, bdc] = await Promise.all([
    getJson(openMeteoUrl.toString()),
    skipSoilFetch ? Promise.resolve(null) : getJson(soilUrl.toString(), pixelGustHeaders),
    hasGps
      ? getJson(
          `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
          undefined,
          2500
        )
      : Promise.resolve(null),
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
  const moistureArr: unknown[] = Array.isArray(meteo.hourly?.soil_moisture_1_to_3cm)
    ? meteo.hourly.soil_moisture_1_to_3cm
    : [];
  const moistureRaw =
    typeof moistureArr[hourIndex] === 'number'
      ? moistureArr[hourIndex]
      : moistureArr.find((v): v is number => typeof v === 'number');
  const soilTempArr: unknown[] = Array.isArray(meteo.hourly?.soil_temperature_0cm)
    ? meteo.hourly.soil_temperature_0cm
    : [];
  const soilTempRaw =
    typeof soilTempArr[hourIndex] === 'number'
      ? soilTempArr[hourIndex]
      : soilTempArr.find((v): v is number => typeof v === 'number');

  const tempC = Math.round(current.temperature_2m * 10) / 10;
  const humidity = Math.round(current.relative_humidity_2m);
  const condition = weatherLabel(Number(current.weather_code ?? 1));
  const precipitation = typeof current.precipitation === 'number'
    ? Math.round(current.precipitation * 10) / 10
    : undefined;

  let resolvedLocation = `${district}, Uganda`;
  let resolvedDistrict: string | undefined = DISTRICTS[district] ? district : undefined;
  if (hasGps) {
    const primaryPlace = bdc?.city || bdc?.principalSubdivision;
    const subPlace = bdc?.locality;
    const country = bdc?.countryName || 'Uganda';
    if (subPlace && primaryPlace && subPlace !== primaryPlace) {
      resolvedLocation = `${subPlace}, ${primaryPlace}`;
    } else if (primaryPlace || subPlace) {
      resolvedLocation = `${primaryPlace || subPlace}, ${country}`;
    } else {
      const nearest = findNearestDistrict(lat, lon);
      if (nearest) {
        resolvedLocation = `${nearest}, Uganda`;
        resolvedDistrict = nearest;
      } else {
        resolvedLocation = `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`;
      }
    }
    const candidateNames = [primaryPlace, subPlace, bdc?.principalSubdivision]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    for (const candidate of candidateNames) {
      const match = Object.keys(DISTRICTS).find((d) =>
        candidate.toLowerCase().includes(d.toLowerCase())
      );
      if (match) {
        resolvedDistrict = match;
        break;
      }
    }
    if (!resolvedDistrict) {
      resolvedDistrict = findNearestDistrict(lat, lon) || undefined;
    }
  }

  const extractSoil = (candidate: any) => {
    const soilData = candidate?.soil || {};
    const rawPh = soilData.phh2o?.['0-5cm'] ?? soilData.phh2o?.['5-15cm'];
    const rawNitrogen = soilData.nitrogen?.['0-5cm'] ?? soilData.nitrogen?.['5-15cm'];
    return {
      ph: typeof rawPh === 'number' && rawPh > 0 && rawPh <= 14 ? Math.round(rawPh * 10) / 10 : undefined,
      nGkg: typeof rawNitrogen === 'number' && rawNitrogen >= 0 ? Math.round(rawNitrogen * 100) / 100 : undefined,
      nLevel:
        typeof rawNitrogen === 'number' && rawNitrogen >= 0
          ? rawNitrogen < 1.5
            ? 'Low'
            : rawNitrogen <= 3
            ? 'Good'
            : 'Optimal'
          : undefined,
      distanceM: candidate?.pixel?.distance_m,
      provider: candidate?.source?.provider,
    };
  };

  let resolvedSoil = extractSoil(soil);
  const cachedSoil = soilCache.get(soilGridKey) || (resolvedDistrict ? soilCache.get(`dist:${resolvedDistrict}`) : undefined);
  if ((resolvedSoil.ph === undefined || resolvedSoil.nLevel === undefined) && cachedSoil && cachedSoil.expiresAt > Date.now()) {
    resolvedSoil = {
      ph: cachedSoil.ph,
      nGkg: cachedSoil.nGkg,
      nLevel: cachedSoil.nLevel,
      distanceM: cachedSoil.distanceM,
      provider: cachedSoil.provider,
    };
  } else if ((resolvedSoil.ph === undefined || resolvedSoil.nLevel === undefined) && Date.now() >= pixelGustCooldownUntil) {
    const anchor = resolvedDistrict ? DISTRICTS[resolvedDistrict] : undefined;
    const pt =
      anchor && (Math.abs(anchor.lat - lat) > 0.005 || Math.abs(anchor.lon - lon) > 0.005)
        ? anchor
        : { lat: lat + 0.04, lon };
    const u = new URL('https://pixelgust.com/v1/soil');
    u.search = new URLSearchParams({
      lat: String(pt.lat),
      lon: String(pt.lon),
      property: 'phh2o,nitrogen',
      depth: '0-5cm,5-15cm',
    }).toString();
    const candidate = await getJson(u.toString(), pixelGustHeaders, 2200);
    const parsed = extractSoil(candidate);
    if (parsed.ph !== undefined) resolvedSoil.ph = parsed.ph;
    if (parsed.nGkg !== undefined) resolvedSoil.nGkg = parsed.nGkg;
    if (parsed.nLevel !== undefined) resolvedSoil.nLevel = parsed.nLevel;
    if (parsed.provider) resolvedSoil.provider = parsed.provider;
  }

  if (resolvedSoil.ph !== undefined && resolvedSoil.nGkg !== undefined && resolvedSoil.nLevel !== undefined) {
    const entry = {
      ph: resolvedSoil.ph,
      nGkg: resolvedSoil.nGkg,
      nLevel: resolvedSoil.nLevel as 'Low' | 'Good' | 'Optimal',
      distanceM: resolvedSoil.distanceM,
      provider: resolvedSoil.provider,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };
    soilCache.set(soilGridKey, entry);
    if (resolvedDistrict) soilCache.set(`dist:${resolvedDistrict}`, entry);
  }

  const result: Record<string, unknown> = {
    tempC,
    humidity,
    windKph: typeof current.wind_speed_10m === 'number' ? Math.round(current.wind_speed_10m) : 0,
    condition,
    location: resolvedLocation,
    advice: humidity >= 85
      ? 'High humidity: inspect shaded tea blocks for fungal lesions and improve airflow.'
      : tempC >= 29
        ? 'Warm conditions: prioritize morning plucking and check young tea mulch.'
        : 'Use current field conditions to guide plucking, weeding and crop monitoring.',
    updatedAt: new Date().toISOString(),
    locationSource: hasGps ? 'gps' : 'district',
    resolvedDistrict,
    dataSource: 'Open-Meteo forecast model',
  };

  if (typeof moistureRaw === 'number') {
    result.soilMoisturePct = Math.max(0, Math.min(100, Math.round(moistureRaw * 100)));
  }
  if (typeof soilTempRaw === 'number') result.soilTempC = Math.round(soilTempRaw * 10) / 10;
  if (precipitation !== undefined) result.precipitationMm = precipitation;
  if (typeof meteo.elevation === 'number') result.elevationM = Math.round(meteo.elevation);

  if (resolvedSoil.ph !== undefined) result.soilPh = resolvedSoil.ph;
  if (resolvedSoil.nGkg !== undefined) result.soilNitrogenGkg = resolvedSoil.nGkg;
  if (resolvedSoil.nLevel !== undefined) result.nitrogenLevel = resolvedSoil.nLevel;
  if (resolvedSoil.distanceM !== undefined) result.soilPixelDistanceM = resolvedSoil.distanceM;
  if (resolvedSoil.provider) result.soilDataSource = resolvedSoil.provider;

  const hasFullSoil = resolvedSoil.ph !== undefined && resolvedSoil.nLevel !== undefined;
  cache.set(cacheKey, {
    data: result,
    expiresAt: Date.now() + (hasFullSoil ? 10 * 60 * 1000 : 60 * 1000),
  });
  return res.status(200).json(result);
}
