import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';

type Req = { method?: string; body?: unknown };
type Res = {
  status: (code: number) => Res;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const inputSchema = z.object({
  imageBase64: z.string().min(100).max(3_500_000),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  district: z.string().max(80).optional(),
  farmName: z.string().max(120).optional(),
  plotName: z.string().max(100).optional(),
  notes: z.string().max(500).optional(),
  language: z.enum(['English', 'Luganda', 'Runyankore', 'Swahili']).default('English'),
});

const outputSchema = {
  type: Type.OBJECT,
  properties: {
    diseaseName: { type: Type.STRING },
    isHealthy: { type: Type.BOOLEAN },
    affectedArea: { type: Type.STRING },
    cause: { type: Type.STRING },
    confidence: { type: Type.NUMBER },
    severity: { type: Type.STRING, enum: ['Low', 'Medium', 'High'] },
    recommendedAction: { type: Type.STRING },
    treatmentSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    followUpDays: { type: Type.NUMBER },
  },
  required: ['diseaseName', 'isHealthy', 'affectedArea', 'cause', 'confidence', 'severity', 'recommendedAction', 'treatmentSteps', 'followUpDays'],
};

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const parsed = inputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scan request.' });
  }
  if (!process.env.GEMINI_API_KEY) {
    console.error('[diagnosis] GEMINI_API_KEY is missing from Vercel environment variables.');
    return res.status(503).json({ error: 'AI diagnosis is temporarily unavailable. Please try again shortly.' });
  }

  try {
    const { imageBase64, mimeType, district, farmName, plotName, notes, language } = parsed.data;
    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z+.-]+;base64,/, '').trim();
    const context = [
      district ? `District: ${district}, Uganda` : 'Region: Uganda tea belt',
      farmName ? `Farm: ${farmName}` : null,
      plotName ? `Plot/Block: ${plotName}` : null,
      notes ? `Farmer notes: ${notes}` : null,
    ].filter(Boolean).join(' | ');

    const languageGuidance: Record<string, string> = {
      English: 'Use clear, natural English.',
      Luganda: 'Write in fluent, natural Luganda as spoken by farmers in Uganda. Use familiar agricultural vocabulary and respectful, simple phrasing. Do not translate word-for-word from English.',
      Runyankore: 'Write in fluent, natural Runyankore as spoken in western Uganda. Use familiar farming vocabulary and respectful, simple phrasing. Do not substitute Luganda or Swahili, and do not translate word-for-word from English.',
      Swahili: 'Write in fluent, natural East African Kiswahili that is easy for Ugandan farmers to understand. Use familiar agricultural vocabulary and respectful, simple phrasing. Do not translate word-for-word from English.',
    };
    // Keep the diagnosis request on the fast path: remote Notion lookups add
    // another network round-trip before the image can reach the vision model.
    const prompt = `You are an experienced tea agronomist for Ugandan Camellia sinensis farms.
Analyze the attached photo for common tea conditions (blister blight, grey/brown blight, red rust, pest damage, nutrient deficiency) or healthy growth.

Farm context: ${context}
Write every farmer-facing field in ${language}. Use clear, natural, concise language suitable for a tea farmer. For Luganda, Runyankore and Swahili, use natural local agricultural phrasing, not literal translation. Keep severity exactly Low, Medium or High.
Return only the requested JSON. Be cautious: do not invent symptoms, disease names, pesticide names or dosages. If the image is unclear or not tea, say a reliable diagnosis cannot be made, use low confidence, and do not recommend chemical treatment. Give safe practical steps; for any chemical use, advise following the product label and local extension guidance.
Use 3 concise treatment steps. followUpDays: 7 for High, 14 for Medium, 21 for Low.`;

    const models = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
    let response: any = null;
    let lastError: any = null;

    for (const model of models) {
      try {
        response = await ai.models.generateContent({
          model,
          contents: [{ parts: [{ text: prompt }, { inlineData: { data: cleanBase64, mimeType } }] }],
          config: { responseMimeType: 'application/json', responseSchema: outputSchema, maxOutputTokens: 700 },
        });
        break;
      } catch (error: any) {
        lastError = error;
        const message = String(error?.message || error || '');
        const transient = error?.status === 503 || error?.status === 429 ||
          message.includes('503') || message.includes('429') ||
          message.includes('UNAVAILABLE') || message.toLowerCase().includes('high demand') ||
          message.toLowerCase().includes('overloaded');
        if (!transient) throw error;
        console.warn(`[diagnosis] ${model} temporarily unavailable; trying fallback model.`);
      }
    }
    if (!response) throw lastError || new Error('All diagnosis models are temporarily unavailable.');

    const raw = String(response.text || '{}').trim();
    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    const result = JSON.parse(first >= 0 && last > first ? raw.slice(first, last + 1) : raw);

    const severity = ['Low', 'Medium', 'High'].includes(result.severity) ? result.severity : 'Medium';
    const confidence = Number(result.confidence);
    const followUpDays = Number(result.followUpDays);
    const steps = Array.isArray(result.treatmentSteps)
      ? result.treatmentSteps.map((s: unknown) => String(s || '').trim()).filter(Boolean).slice(0, 8)
      : [];

    return res.status(200).json({
      diseaseName: String(result.diseaseName || 'Tea Leaf Observation').trim().slice(0, 120) || 'Tea Leaf Observation',
      isHealthy: result.isHealthy === true,
      affectedArea: String(result.affectedArea || 'Foliage').trim().slice(0, 100) || 'Foliage',
      cause: String(result.cause || 'Uncertain').trim().slice(0, 100) || 'Uncertain',
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(100, Math.round(confidence))) : 75,
      severity,
      recommendedAction: String(result.recommendedAction || 'Inspect nearby tea bushes and monitor for changes.').trim().slice(0, 600) || 'Inspect nearby tea bushes and monitor for changes.',
      treatmentSteps: steps.length ? steps : ['Inspect affected tea bushes closely and monitor nearby plants.'],
      followUpDays: Number.isFinite(followUpDays) ? Math.max(1, Math.min(60, Math.round(followUpDays))) : (severity === 'High' ? 7 : severity === 'Medium' ? 14 : 21),
    });
  } catch (error: any) {
    console.error('[diagnosis] Gemini request failed:', error);
    const message = String(error?.message || '');
    const temporary = error?.status === 503 || error?.status === 429 ||
      message.includes('503') || message.includes('429') || message.includes('UNAVAILABLE') ||
      message.toLowerCase().includes('overloaded');
    return res.status(502).json({
      error: temporary
        ? 'The diagnosis model is temporarily busy. Please retry the scan in a moment.'
        : 'Unable to complete leaf diagnosis. Check the AI service configuration and try again.',
    });
  }
}
