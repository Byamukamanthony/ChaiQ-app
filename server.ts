import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Firebase Admin for ID token verification (no IAM required)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// speechMetadata and speechConfig require v1beta (@google/genai >= 3.0.0 defaults to v1)
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  const token = authHeader.split('Bearer ')[1];
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    return next();
  } catch (err) {
    console.error('Token verification failed:', err);
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
};

// Server Telemetry (for System Monitoring Console)
const telemetry = {
  startedAt: Date.now(),
  aiDiagnosesCount: 0,
  aiDiagnosesErrors: 0,
  aiTotalLatencyMs: 0,
  ttsRequestsCount: 0,
  weatherRequestsCount: 0,
};

import marketplaceHandler from './api/marketplace.ts';

// Uganda tea district coordinates (primary districts + urban hubs)
const UGANDA_DISTRICT_COORDS: Record<string, { lat: number; lon: number }> = {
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
  Kiboga: { lat: 0.9167, lon: 31.7667 },
  Mityana: { lat: 0.4175, lon: 32.0228 },
};

function findNearestUgandaDistrict(lat: number, lon: number): string | null {
  if (lat < -1.6 || lat > 4.3 || lon < 29.5 || lon > 35.1) return null;
  let bestName: string | null = null;
  let bestDist = Infinity;
  for (const [name, c] of Object.entries(UGANDA_DISTRICT_COORDS)) {
    const d = (c.lat - lat) ** 2 + (c.lon - lon) ** 2;
    if (d < bestDist) {
      bestDist = d;
      bestName = name;
    }
  }
  return bestName;
}

const weatherCache = new Map<string, { data: any; expiresAt: number }>();
const soilCache = new Map<
  string,
  { ph: number; nGkg: number; nLevel: 'Low' | 'Good' | 'Optimal'; expiresAt: number }
>();
let pixelGustCooldownUntil = 0;
const liveMarketCache = new Map<
  string,
  { items: any[]; sources: { title: string; uri: string }[]; fetchedAt: string; expiresAt: number }
>();

const diagnoseRequestSchema = z.object({
  imageBase64: z.string().min(100, 'Image payload is too small').max(3_500_000, 'Image exceeds 2.5MB limit'),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  district: z.string().max(80).optional(),
  farmName: z.string().max(120).optional(),
  plotName: z.string().max(100).optional(),
  notes: z.string().max(500).optional(),
});

const ttsRequestSchema = z.object({
  text: z.string().min(5).max(1500),
  language: z.enum(['English', 'Luganda', 'Runyankore', 'Swahili']),
});

function getTeaAdvice(condition: string, tempC: number, humidity: number): string {
  const lower = condition.toLowerCase();
  if (lower.includes('rain') || lower.includes('drizzle') || lower.includes('storm')) {
    return 'Wet foliage increases Blister Blight risk. Pause foliar sprays until leaves dry.';
  }
  if (humidity >= 85) {
    return 'High humidity detected. Inspect shaded blocks for fungal lesions and improve airflow.';
  }
  if (tempC >= 29) {
    return 'Warm afternoon conditions. Prioritize morning plucking and check young tea mulch.';
  }
  return 'Favorable canopy weather for routine plucking, weeding, and balanced NPK top-dressing.';
}

function mapWeatherCode(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code <= 3) return 'Partly Cloudy';
  if (code <= 48) return 'Morning Mist';
  if (code <= 67) return 'Light Rain';
  if (code <= 82) return 'Rain Showers';
  return 'Thunderstorms';
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      uptimeSeconds: Math.floor((Date.now() - telemetry.startedAt) / 1000),
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/monitoring', requireAuth, (_req: AuthRequest, res: Response) => {
    const avgLatencyMs =
      telemetry.aiDiagnosesCount > 0
        ? Math.round(telemetry.aiTotalLatencyMs / telemetry.aiDiagnosesCount)
        : 0;

    res.json({
      uptimeSeconds: Math.floor((Date.now() - telemetry.startedAt) / 1000),
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      aiDiagnosesCount: telemetry.aiDiagnosesCount,
      aiDiagnosesErrors: telemetry.aiDiagnosesErrors,
      avgAiLatencyMs: avgLatencyMs,
      ttsRequestsCount: telemetry.ttsRequestsCount,
      weatherRequestsCount: telemetry.weatherRequestsCount,
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/ai/diagnose', requireAuth, async (req: AuthRequest, res: Response) => {
    const parsed = diagnoseRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scan request.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'AI diagnosis service is not configured. Add GEMINI_API_KEY in Settings > Secrets.',
      });
    }

    const startTime = Date.now();
    telemetry.aiDiagnosesCount += 1;

    try {
      const { imageBase64, mimeType, district, farmName, plotName, notes } = parsed.data;
      const contextLines = [
        district ? `District: ${district}, Uganda` : 'Region: Uganda tea belt',
        farmName ? `Farm: ${farmName}` : null,
        plotName ? `Plot/Block: ${plotName}` : null,
        notes ? `Farmer notes: ${notes}` : null,
      ]
        .filter(Boolean)
        .join(' | ');

      const prompt = `You are a senior tea agronomist specializing in Ugandan tea cultivation (Camellia sinensis).
Analyze the provided leaf/crop photo carefully. Identify the condition accurately (e.g., Blister Blight, Grey Blight, Brown Blight, Red Rust, Tea Mosquito Bug Damage, Red Spider Mite, Nitrogen Deficiency, Potassium Deficiency, or Healthy Tea Leaf).
Context: ${contextLines}

Return strictly JSON matching the schema:
- diseaseName: Clear condition title (e.g. "Blister Blight Detected" or "Healthy Tea Leaf")
- affectedArea: Concise affected plant part (e.g. "Young Leaves & Shoots", "Mature Foliage", "Leaves & Stems", "None")
- cause: Short root cause category (e.g. "Fungal", "Pest", "Nutrient", "Environmental", "Healthy")
- confidence: Integer 0-100
- severity: "Low", "Medium", or "High" (Use "Low" if healthy)
- recommendedAction: 1-2 clear, practical sentences telling the farmer what to do right away.
- treatmentSteps: 3 to 5 specific, actionable field steps suitable for smallholder or estate tea farmers in Uganda.
- followUpDays: Recommended integer number of days for follow-up inspection (e.g. 7 for High, 14 for Medium, 21 for Low).`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            parts: [
              { text: prompt },
              { inlineData: { data: imageBase64, mimeType } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              diseaseName: { type: Type.STRING },
              affectedArea: { type: Type.STRING },
              cause: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
              severity: { type: Type.STRING, enum: ['Low', 'Medium', 'High'] },
              recommendedAction: { type: Type.STRING },
              treatmentSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
              followUpDays: { type: Type.NUMBER },
            },
            required: [
              'diseaseName',
              'affectedArea',
              'cause',
              'confidence',
              'severity',
              'recommendedAction',
              'treatmentSteps',
              'followUpDays',
            ],
          },
        },
      });

      const rawText = (response.text || '{}').trim();
      const firstBrace = rawText.indexOf('{');
      const lastBrace = rawText.lastIndexOf('}');
      const jsonBody =
        firstBrace !== -1 && lastBrace > firstBrace
          ? rawText.slice(firstBrace, lastBrace + 1)
          : rawText;
      const result = JSON.parse(jsonBody);
      telemetry.aiTotalLatencyMs += Date.now() - startTime;
      return res.json(result);
    } catch (error: any) {
      telemetry.aiDiagnosesErrors += 1;
      console.error('Server Gemini diagnosis error:', error);
      return res.status(502).json({
        error: error?.message || 'Unable to complete leaf diagnosis. Please try again.',
      });
    }
  });

  app.post('/api/ai/tts', requireAuth, async (req: AuthRequest, res: Response) => {
    const parsed = ttsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid audio request.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Voice guidance service is not configured. Add GEMINI_API_KEY in Settings > Secrets.',
      });
    }

    telemetry.ttsRequestsCount += 1;

    try {
      const { text, language } = parsed.data;
      let spokenScript = text;

      if (language !== 'English') {
        const translation = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Translate the following tea farming treatment guidance accurately and naturally into ${language} for a Ugandan tea farmer. Keep it clear, practical, and concise (max 90 words). Return only the translated text.\n\n${text}`,
        });
        if (translation.text?.trim()) {
          spokenScript = translation.text.trim();
        }
      }

      const ttsResponse = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: spokenScript,
                speechMetadata: {
                  style: 'Warm, clear, reassuring agricultural extension advisor',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const base64Audio = ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        return res.status(502).json({ error: 'Audio synthesis did not return audio data.' });
      }

      return res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        translatedText: spokenScript,
      });
    } catch (error: any) {
      console.error('Server TTS error:', error);
      return res.status(502).json({
        error: error?.message || 'Unable to generate audio guidance right now.',
      });
    }
  });

  app.get('/api/weather', async (req: Request, res: Response) => {
    telemetry.weatherRequestsCount += 1;
    const districtParam = typeof req.query.district === 'string' ? req.query.district : 'Kampala';
    const fallbackCoords = UGANDA_DISTRICT_COORDS[districtParam] || UGANDA_DISTRICT_COORDS.Kampala;

    const latRaw = typeof req.query.lat === 'string' ? parseFloat(req.query.lat) : NaN;
    const lonRaw = typeof req.query.lon === 'string' ? parseFloat(req.query.lon) : NaN;
    const hasGpsCoords =
      Number.isFinite(latRaw) &&
      Number.isFinite(lonRaw) &&
      latRaw >= -90 &&
      latRaw <= 90 &&
      lonRaw >= -180 &&
      lonRaw <= 180;
    const lat = hasGpsCoords ? latRaw : fallbackCoords.lat;
    const lon = hasGpsCoords ? lonRaw : fallbackCoords.lon;

    const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)},${hasGpsCoords ? 'gps' : districtParam}`;
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json(cached.data);
    }

    try {
      const fetchJsonWithTimeout = async (url: string, headers?: Record<string, string>, ms = 4500) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        try {
          const resp = await fetch(url, { headers, signal: controller.signal });
          if (!resp.ok) return null;
          return await resp.json();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const weatherApiKey = process.env.WEATHERAPI_KEY;
      const openMeteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,precipitation&hourly=soil_moisture_1_to_3cm,soil_temperature_0cm&forecast_days=1&timezone=auto`;
      const buildSoilUrl = (qLat: number, qLon: number) =>
        `https://pixelgust.com/v1/soil?lat=${qLat}&lon=${qLon}&property=phh2o,nitrogen&depth=0-5cm,5-15cm`;
      const bigDataCloudUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`;
      const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14`;
      const photonUrl = `https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`;

      const fetchSoilPoint = async (qLat: number, qLon: number, ms = 2400) => {
        if (Date.now() < pixelGustCooldownUntil) return null;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        try {
          const headers: Record<string, string> = { Accept: 'application/json' };
          if (process.env.PIXELGUST_API_KEY) headers['X-API-Key'] = process.env.PIXELGUST_API_KEY;
          const resp = await fetch(buildSoilUrl(qLat, qLon), { headers, signal: controller.signal });
          if (resp.status === 429) {
            pixelGustCooldownUntil = Date.now() + 65 * 1000;
            return null;
          }
          if (!resp.ok) return null;
          return await resp.json();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const soilGridKey = `grid:${lat.toFixed(1)},${lon.toFixed(1)}`;
      const districtSoilKey = !hasGpsCoords
        ? `dist:${districtParam}`
        : `dist:${findNearestUgandaDistrict(lat, lon) || districtParam}`;
      const cachedSoil = soilCache.get(soilGridKey) || soilCache.get(districtSoilKey);
      const hasValidCachedSoil = Boolean(cachedSoil && cachedSoil.expiresAt > Date.now());

      const [weatherApiRes, openMeteoRes, soilRes, bdcRes, geoRes, photonRes] = await Promise.all([
        weatherApiKey
          ? fetchJsonWithTimeout(
              `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(weatherApiKey)}&q=${lat},${lon}`,
              undefined,
              2500
            )
          : Promise.resolve(null),
        fetchJsonWithTimeout(openMeteoUrl, undefined, 3200),
        hasValidCachedSoil ? Promise.resolve(null) : fetchSoilPoint(lat, lon, 2500),
        hasGpsCoords ? fetchJsonWithTimeout(bigDataCloudUrl, undefined, 2000) : Promise.resolve(null),
        hasGpsCoords
          ? fetchJsonWithTimeout(nominatimUrl, { 'User-Agent': 'ChaiQ-AgriTech/1.0' }, 2400)
          : Promise.resolve(null),
        hasGpsCoords ? fetchJsonWithTimeout(photonUrl, undefined, 2400) : Promise.resolve(null),
      ]);

      let tempC: number | undefined;
      let humidity: number | undefined;
      let windKph: number | undefined;
      let condition: string | undefined;
      let location = hasGpsCoords
        ? `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`
        : `${districtParam}, Uganda`;
      let precipitationMm: number | undefined;
      let resolvedGpsName = false;

      if (weatherApiRes && !weatherApiRes.error && weatherApiRes.current) {
        tempC = Math.round(weatherApiRes.current.temp_c);
        humidity = Math.round(weatherApiRes.current.humidity);
        windKph = Math.round(weatherApiRes.current.wind_kph);
        condition = weatherApiRes.current.condition?.text || 'Clear';
        if (weatherApiRes.location?.name) {
          location = `${weatherApiRes.location.name}, ${weatherApiRes.location.country || 'Uganda'}`;
          resolvedGpsName = true;
        }
      }

      let soilMoisturePct: number | undefined;
      let soilTempC: number | undefined;
      let elevationM: number | undefined;

      if (openMeteoRes?.current) {
        const current = openMeteoRes.current;
        if (tempC === undefined) tempC = Math.round(current.temperature_2m);
        if (humidity === undefined) humidity = Math.round(current.relative_humidity_2m);
        if (windKph === undefined) windKph = Math.round(current.wind_speed_10m);
        if (!condition) condition = mapWeatherCode(Number(current.weather_code ?? 1));
        if (typeof current.precipitation === 'number') {
          precipitationMm = Math.round(current.precipitation * 10) / 10;
        }
        if (typeof openMeteoRes.elevation === 'number') {
          elevationM = Math.round(openMeteoRes.elevation);
        }

        const times: string[] = Array.isArray(openMeteoRes.hourly?.time) ? openMeteoRes.hourly.time : [];
        const currentHourPrefix = typeof current.time === 'string' ? current.time.slice(0, 13) : '';
        const foundIdx = currentHourPrefix ? times.findIndex((t) => t.startsWith(currentHourPrefix)) : 0;
        const idx = foundIdx >= 0 ? foundIdx : 0;

        const smArr = Array.isArray(openMeteoRes.hourly?.soil_moisture_1_to_3cm)
          ? openMeteoRes.hourly.soil_moisture_1_to_3cm
          : [];
        const smVal =
          typeof smArr[idx] === 'number'
            ? smArr[idx]
            : smArr.find((v: unknown): v is number => typeof v === 'number');
        if (typeof smVal === 'number') {
          soilMoisturePct = Math.max(0, Math.min(100, Math.round(smVal * 100)));
        }

        const stArr = Array.isArray(openMeteoRes.hourly?.soil_temperature_0cm)
          ? openMeteoRes.hourly.soil_temperature_0cm
          : [];
        const stVal =
          typeof stArr[idx] === 'number'
            ? stArr[idx]
            : stArr.find((v: unknown): v is number => typeof v === 'number');
        if (typeof stVal === 'number') {
          soilTempC = Math.round(stVal);
        }
      }

      if (tempC === undefined || humidity === undefined || windKph === undefined || !condition) {
        throw new Error('Weather providers unavailable');
      }

      if (hasGpsCoords && geoRes?.address) {
        const addr = geoRes.address;
        const primaryPlace =
          addr.city ||
          addr.town ||
          addr.municipality ||
          addr.county ||
          addr.state_district ||
          addr.state;
        const subPlace = addr.suburb || addr.neighbourhood || addr.village;
        const country = addr.country || '';
        if (subPlace && primaryPlace && subPlace !== primaryPlace) {
          location = `${subPlace}, ${primaryPlace}`;
          resolvedGpsName = true;
        } else if (primaryPlace || subPlace) {
          const place = primaryPlace || subPlace;
          location = country ? `${place}, ${country}` : place;
          resolvedGpsName = true;
        }
      }

      if (hasGpsCoords && !resolvedGpsName && bdcRes && (bdcRes.locality || bdcRes.city || bdcRes.principalSubdivision)) {
        const subPlace = bdcRes.locality;
        const primaryPlace = bdcRes.city || bdcRes.principalSubdivision;
        const country = bdcRes.countryName || '';
        if (subPlace && primaryPlace && subPlace !== primaryPlace) {
          location = `${subPlace}, ${primaryPlace}`;
          resolvedGpsName = true;
        } else if (primaryPlace || subPlace) {
          const place = primaryPlace || subPlace;
          location = country ? `${place}, ${country}` : place;
          resolvedGpsName = true;
        }
      }

      if (hasGpsCoords && !resolvedGpsName && photonRes?.features?.[0]?.properties) {
        const props = photonRes.features[0].properties;
        const primaryPlace = props.city || props.town || props.county || props.state;
        const subPlace = props.locality || props.district;
        const country = props.country || '';
        if (subPlace && primaryPlace && subPlace !== primaryPlace) {
          location = `${subPlace}, ${primaryPlace}`;
          resolvedGpsName = true;
        } else if (primaryPlace || subPlace) {
          const place = primaryPlace || subPlace;
          location = country ? `${place}, ${country}` : place;
          resolvedGpsName = true;
        }
      }

      if (hasGpsCoords && !resolvedGpsName) {
        const nearestUg = findNearestUgandaDistrict(lat, lon);
        if (nearestUg) {
          location = `${nearestUg}, Uganda`;
          resolvedGpsName = true;
        }
      }

      let resolvedDistrict: string | undefined = UGANDA_DISTRICT_COORDS[districtParam]
        ? districtParam
        : undefined;
      if (hasGpsCoords) {
        const matchDistrictFromText = (text: string) =>
          Object.keys(UGANDA_DISTRICT_COORDS).find((d) =>
            text.toLowerCase().includes(d.toLowerCase())
          );
        resolvedDistrict =
          matchDistrictFromText(location) ||
          findNearestUgandaDistrict(lat, lon) ||
          undefined;
      }

      const extractSoilValues = (candidate: any) => {
        const soil = candidate?.soil;
        if (!soil) return { ph: undefined, nGkg: undefined, nLevel: undefined as 'Low' | 'Good' | 'Optimal' | undefined };
        const rawPh = soil.phh2o?.['0-5cm'] ?? soil.phh2o?.['5-15cm'];
        const rawN = soil.nitrogen?.['0-5cm'] ?? soil.nitrogen?.['5-15cm'];
        const ph =
          typeof rawPh === 'number' && rawPh > 0 && rawPh <= 14
            ? Math.round(rawPh * 10) / 10
            : undefined;
        const nGkg =
          typeof rawN === 'number' && rawN >= 0
            ? Math.round(rawN * 100) / 100
            : undefined;
        const nLevel: 'Low' | 'Good' | 'Optimal' | undefined =
          typeof rawN === 'number' && rawN >= 0
            ? rawN < 1.5
              ? 'Low'
              : rawN <= 3.0
              ? 'Good'
              : 'Optimal'
            : undefined;
        return { ph, nGkg, nLevel };
      };

      let { ph: soilPh, nGkg: soilNitrogenGkg, nLevel: nitrogenLevel } = hasValidCachedSoil && cachedSoil
        ? { ph: cachedSoil.ph, nGkg: cachedSoil.nGkg, nLevel: cachedSoil.nLevel }
        : extractSoilValues(soilRes);

      // SoilGrids skips built-up city center pixels (e.g. central Kampala).
      // Check district cache first, then try AT MOST ONE nearby non-urban pixel so we never trip rate limits.
      if (soilPh === undefined || nitrogenLevel === undefined) {
        const resolvedDistKey = resolvedDistrict ? `dist:${resolvedDistrict}` : '';
        const distCached = resolvedDistKey ? soilCache.get(resolvedDistKey) : undefined;
        if (distCached && distCached.expiresAt > Date.now()) {
          soilPh = distCached.ph;
          soilNitrogenGkg = distCached.nGkg;
          nitrogenLevel = distCached.nLevel;
        } else {
          const anchor = resolvedDistrict ? UGANDA_DISTRICT_COORDS[resolvedDistrict] : undefined;
          const fallbackPt =
            anchor && (Math.abs(anchor.lat - lat) > 0.005 || Math.abs(anchor.lon - lon) > 0.005)
              ? anchor
              : { lat: lat + 0.04, lon };
          const fallbackRes = await fetchSoilPoint(fallbackPt.lat, fallbackPt.lon, 2000);
          const parsed = extractSoilValues(fallbackRes);
          if (parsed.ph !== undefined) soilPh = parsed.ph;
          if (parsed.nGkg !== undefined) soilNitrogenGkg = parsed.nGkg;
          if (parsed.nLevel !== undefined) nitrogenLevel = parsed.nLevel;
        }
      }

      if (soilPh !== undefined && soilNitrogenGkg !== undefined && nitrogenLevel !== undefined) {
        const soilEntry = {
          ph: soilPh,
          nGkg: soilNitrogenGkg,
          nLevel: nitrogenLevel,
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        };
        soilCache.set(soilGridKey, soilEntry);
        if (resolvedDistrict) soilCache.set(`dist:${resolvedDistrict}`, soilEntry);
      }

      const payload: Record<string, any> = {
        tempC,
        humidity,
        windKph,
        condition,
        location,
        advice: getTeaAdvice(condition, tempC, humidity),
        updatedAt: new Date().toISOString(),
        locationSource: hasGpsCoords ? 'gps' : 'district',
      };
      if (resolvedDistrict) payload.resolvedDistrict = resolvedDistrict;
      if (soilMoisturePct !== undefined) payload.soilMoisturePct = soilMoisturePct;
      if (soilTempC !== undefined) payload.soilTempC = soilTempC;
      if (soilPh !== undefined) payload.soilPh = soilPh;
      if (nitrogenLevel !== undefined) payload.nitrogenLevel = nitrogenLevel;
      if (soilNitrogenGkg !== undefined) payload.soilNitrogenGkg = soilNitrogenGkg;
      if (elevationM !== undefined) payload.elevationM = elevationM;
      if (precipitationMm !== undefined) payload.precipitationMm = precipitationMm;

      if (!hasGpsCoords || resolvedGpsName) {
        const hasFullSoil = soilPh !== undefined && nitrogenLevel !== undefined;
        weatherCache.set(cacheKey, {
          data: payload,
          expiresAt: Date.now() + (hasFullSoil ? 10 * 60 * 1000 : 60 * 1000),
        });
      }
      return res.json(payload);
    } catch (error) {
      console.error('Weather fetch failed:', error);
      return res.status(502).json({ error: 'Unable to fetch live weather right now.' });
    }
  });

  app.get('/api/marketplace', async (req: Request, res: Response) => {
    try {
      await marketplaceHandler(req as any, res as any);
    } catch (error) {
      console.error('Marketplace handler failed:', error);
      res.status(502).json({ error: 'Unable to load external marketplace catalogue.' });
    }
  });

  app.get('/api/marketplace/live', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Live marketplace search requires GEMINI_API_KEY in Settings > Secrets.',
      });
    }

    const today = new Date().toISOString().slice(0, 10);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const cacheKey = `uganda-tea-${today}`;
    const cached = liveMarketCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      return res.json({
        date: today,
        fetchedAt: cached.fetchedAt,
        cached: true,
        items: cached.items,
        sources: cached.sources,
      });
    }

    try {
      const prompt = `Today's date is ${today}. Use Google Search to find 12 REAL, currently listed agricultural products, inputs, tools, and tea farming equipment/produce available for sale online in Uganda right now (check Ugandan agro-dealers and marketplaces such as jiji.ug, ubuy.ug, bukoolachemicals.com, baltonuganda.com, farmgainafrica.org, qualitychemicals.co.ug, jumia.ug, or Ugandan hardware/agro suppliers).

Include a practical mix specifically useful for Ugandan tea farmers:
1. NPK 25-5-5 / Tea Formula compound fertilizer (50kg bag)
2. Urea 46% N or CAN 26% N top-dressing fertilizer (50kg bag)
3. Portable battery or motorized handheld tea leaf plucker / harvester machine
4. 16L manual heavy-duty knapsack sprayer
5. Motorized backpack sprayer / mist blower
6. Curved tea pruning knife or heavy-duty pruning shears / secateurs
7. Copper-based fungicide (e.g. Copper Oxychloride / Ridomil) for tea Blister Blight control
8. Foliar tea booster / liquid micronutrient fertilizer
9. Woven tea plucking basket or waterproof harvest tarpaulin
10. Digital hanging weighing scale for green tea leaf collection
11. Clonal tea seedlings (e.g. TRFK 303/577 or TRFK 6/8) or shade tree seedlings
12. Fresh green tea leaf or bulk Ugandan CTC/orthodox tea pricing

Return ONLY a valid JSON array of 12 objects (at least 10 items required, no markdown outside the JSON, no commentary). Each object must have:
- "title": concise real product title found in Uganda (max 85 chars)
- "description": practical 1-2 sentence spec & tea farming use (max 220 chars)
- "price": integer price in UGX (no commas, realistic current Ugandan price from search results)
- "unit": short unit label e.g. "50 kg bag", "per unit", "16L tank", "1 kg pack", "per kg"
- "category": strictly one of "Inputs", "Equipment", "Leaves", "Services", "Other"
- "district": Ugandan city/district where sold e.g. "Kampala", "Kabarole", "Mukono", "Bushenyi", "Wakiso", "Mubende", "Mbarara"
- "sellerName": real Ugandan store, dealer, or marketplace name from search (max 60 chars)
- "sourceUrl": direct product or marketplace URL found in search (or empty string if unavailable)
- "imageKey": strictly one of "fertilizer", "plucker", "sprayer", "pruning", "basket", "leaves"`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const rawText = (response.text || '').trim();
      const firstBracket = rawText.indexOf('[');
      const lastBracket = rawText.lastIndexOf(']');
      if (firstBracket === -1 || lastBracket === -1 || lastBracket <= firstBracket) {
        throw new Error('Live search returned an unexpected format.');
      }

      const jsonSlice = rawText
        .slice(firstBracket, lastBracket + 1)
        .replace(/,\s*([}\]])/g, '$1');
      const parsedItems = JSON.parse(jsonSlice);
      if (!Array.isArray(parsedItems) || parsedItems.length === 0) {
        throw new Error('No Ugandan tea marketplace items were returned.');
      }

      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources: { title: string; uri: string }[] = [];
      const seenUris = new Set<string>();
      for (const chunk of rawChunks) {
        const uri = chunk?.web?.uri;
        const title = chunk?.web?.title;
        if (typeof uri === 'string' && uri.startsWith('http') && !seenUris.has(uri)) {
          seenUris.add(uri);
          sources.push({
            title: typeof title === 'string' && title.trim() ? title.trim() : 'Uganda Supplier',
            uri,
          });
        }
      }

      // Extract real og:image / product images from grounding URLs or item sourceUrls (fast 1.8s timeout)
      const resolvePageImageAndUrl = async (
        candidateUrl: string
      ): Promise<{ finalUrl: string; imageUrl?: string }> => {
        if (!candidateUrl || !candidateUrl.startsWith('http')) {
          return { finalUrl: candidateUrl };
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1800);
        try {
          const resp = await fetch(candidateUrl, {
            redirect: 'follow',
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; ChaiQ-AgriTech/1.0)',
              Accept: 'text/html,application/xhtml+xml',
            },
          });
          const finalUrl = resp.url || candidateUrl;
          if (!resp.ok) return { finalUrl };
          const cType = resp.headers.get('content-type') || '';
          if (!cType.includes('text/html')) return { finalUrl };
          const html = (await resp.text()).slice(0, 45000);
          const ogMatch =
            html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
            html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
            html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
          const rawImg = ogMatch?.[1]?.trim();
          if (
            rawImg &&
            rawImg.startsWith('https://') &&
            !rawImg.includes('favicon') &&
            !rawImg.endsWith('.svg')
          ) {
            return { finalUrl, imageUrl: rawImg };
          }
          return { finalUrl };
        } catch {
          return { finalUrl: candidateUrl };
        } finally {
          clearTimeout(timer);
        }
      };

      const resolvedSources = await Promise.all(
        sources.slice(0, 8).map(async (s) => {
          const resolved = await resolvePageImageAndUrl(s.uri);
          return {
            ...s,
            uri: resolved.finalUrl || s.uri,
            imageUrl: resolved.imageUrl,
          };
        })
      );

      const allowedCats = new Set(['Inputs', 'Equipment', 'Leaves', 'Services', 'Other']);
      const allowedKeys = new Set(['fertilizer', 'plucker', 'sprayer', 'pruning', 'basket', 'leaves']);

      const items = parsedItems.slice(0, 14).map((raw: any, index: number) => {
        const title = String(raw?.title || 'Uganda Tea Supply').trim().slice(0, 95);
        const description = String(
          raw?.description || 'Verified Ugandan tea farming input or equipment listing.'
        )
          .trim()
          .slice(0, 260);
        const priceNum = Number(String(raw?.price ?? 0).replace(/[^0-9.]/g, ''));
        const price = Number.isFinite(priceNum) && priceNum > 0 ? Math.round(priceNum) : 50000;
        const category = allowedCats.has(raw?.category) ? raw.category : 'Inputs';
        const imageKey = allowedKeys.has(raw?.imageKey) ? raw.imageKey : 'fertilizer';
        const district = String(raw?.district || 'Kampala').trim().slice(0, 60);
        const sellerName = String(raw?.sellerName || 'Uganda Agro-Dealer').trim().slice(0, 80);
        const unit = String(raw?.unit || 'per unit').trim().slice(0, 32);

        const rawUrl = typeof raw?.sourceUrl === 'string' && raw.sourceUrl.startsWith('http')
          ? raw.sourceUrl
          : '';
        const matchedSource =
          resolvedSources.find(
            (s) =>
              rawUrl &&
              (s.uri === rawUrl ||
                s.title.toLowerCase().includes(sellerName.toLowerCase().split(' ')[0] || ''))
          ) || resolvedSources[index % Math.max(1, resolvedSources.length)];

        const finalSourceUrl = rawUrl && !rawUrl.includes('vertexaisearch.cloud.google.com')
          ? rawUrl
          : matchedSource?.uri || '';

        let sourceDomain = 'Uganda Web';
        if (finalSourceUrl) {
          try {
            sourceDomain = new URL(finalSourceUrl).hostname.replace(/^www\./, '');
          } catch {
            // Keep default label
          }
        }

        return {
          id: `live_${today}_${index}`,
          title,
          description,
          price,
          currency: 'UGX',
          unit,
          category,
          district,
          sellerName,
          sourceUrl: finalSourceUrl,
          sourceDomain,
          liveImageUrl: matchedSource?.imageUrl || '',
          imageKey,
          fetchedDate: today,
          isLiveWeb: true,
        };
      });

      const fetchedAt = new Date().toISOString();
      liveMarketCache.set(cacheKey, {
        items,
        sources: resolvedSources.map(({ title, uri }) => ({ title, uri })),
        fetchedAt,
        expiresAt: Date.now() + 4 * 60 * 60 * 1000,
      });

      return res.json({
        date: today,
        fetchedAt,
        cached: false,
        items,
        sources: resolvedSources.map(({ title, uri }) => ({ title, uri })),
      });
    } catch (error: any) {
      console.error('Live Uganda marketplace fetch failed:', error);
      return res.status(502).json({
        error: error?.message || 'Unable to fetch live Ugandan marketplace items right now.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ChaiQ server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ChaiQ server:', err);
  process.exit(1);
});
