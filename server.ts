import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { GoogleGenAI, Type } from '@google/genai';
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

// Uganda tea district coordinates fallback (all 12 tea districts)
const UGANDA_DISTRICT_COORDS: Record<string, { lat: number; lon: number }> = {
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

const weatherCache = new Map<string, { data: any; expiresAt: number }>();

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
      const result = JSON.parse(rawText);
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

      const ttsResponse = await ai.models.generateContent({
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
    const districtParam = typeof req.query.district === 'string' ? req.query.district : 'Kabarole';
    const fallbackCoords = UGANDA_DISTRICT_COORDS[districtParam] || UGANDA_DISTRICT_COORDS.Kabarole;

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
      const soilUrl = `https://pixelgust.com/v1/soil?lat=${lat}&lon=${lon}&property=phh2o,nitrogen&depth=0-5cm,5-15cm`;
      const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14`;
      const photonUrl = `https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`;

      const [weatherApiRes, openMeteoRes, soilRes, geoRes, photonRes] = await Promise.all([
        weatherApiKey
          ? fetchJsonWithTimeout(
              `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(weatherApiKey)}&q=${lat},${lon}`
            )
          : Promise.resolve(null),
        fetchJsonWithTimeout(openMeteoUrl),
        fetchJsonWithTimeout(soilUrl, process.env.PIXELGUST_API_KEY ? { 'X-API-Key': process.env.PIXELGUST_API_KEY } : {}),
        hasGpsCoords
          ? fetchJsonWithTimeout(nominatimUrl, { 'User-Agent': 'ChaiQ-AgriTech/1.0' })
          : Promise.resolve(null),
        hasGpsCoords ? fetchJsonWithTimeout(photonUrl) : Promise.resolve(null),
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

        const smArr = openMeteoRes.hourly?.soil_moisture_1_to_3cm;
        if (Array.isArray(smArr) && typeof smArr[idx] === 'number') {
          soilMoisturePct = Math.max(0, Math.min(100, Math.round(smArr[idx] * 100)));
        }

        const stArr = openMeteoRes.hourly?.soil_temperature_0cm;
        if (Array.isArray(stArr) && typeof stArr[idx] === 'number') {
          soilTempC = Math.round(stArr[idx]);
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

      let soilPh: number | undefined;
      let soilNitrogenGkg: number | undefined;
      let nitrogenLevel: 'Low' | 'Good' | 'Optimal' | undefined;

      if (soilRes?.soil) {
        const rawPh = soilRes.soil.phh2o?.['0-5cm'] ?? soilRes.soil.phh2o?.['5-15cm'];
        if (typeof rawPh === 'number' && rawPh > 0 && rawPh <= 14) {
          soilPh = Math.round(rawPh * 10) / 10;
        }
        const rawN = soilRes.soil.nitrogen?.['0-5cm'] ?? soilRes.soil.nitrogen?.['5-15cm'];
        if (typeof rawN === 'number' && rawN >= 0) {
          soilNitrogenGkg = Math.round(rawN * 100) / 100;
          nitrogenLevel = rawN < 1.5 ? 'Low' : rawN <= 3.0 ? 'Good' : 'Optimal';
        }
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
      if (soilMoisturePct !== undefined) payload.soilMoisturePct = soilMoisturePct;
      if (soilTempC !== undefined) payload.soilTempC = soilTempC;
      if (soilPh !== undefined) payload.soilPh = soilPh;
      if (nitrogenLevel !== undefined) payload.nitrogenLevel = nitrogenLevel;
      if (soilNitrogenGkg !== undefined) payload.soilNitrogenGkg = soilNitrogenGkg;
      if (elevationM !== undefined) payload.elevationM = elevationM;
      if (precipitationMm !== undefined) payload.precipitationMm = precipitationMm;

      if (!hasGpsCoords || resolvedGpsName) {
        weatherCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 10 * 60 * 1000 });
      }
      return res.json(payload);
    } catch (error) {
      console.error('Weather fetch failed:', error);
      return res.status(502).json({ error: 'Unable to fetch live weather right now.' });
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
