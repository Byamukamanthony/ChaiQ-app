import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { getVerifiedTeaGuidance } from '../_lib/notion';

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
    return res.status(503).json({ error: 'AI diagnosis is not configured. Add GEMINI_API_KEY to the Vercel project environment and redeploy.' });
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
    let verifiedGuidance: Array<{ topic: string; guidance: string; source: string; sourceUrl: string }> = [];
    try {
      verifiedGuidance = await getVerifiedTeaGuidance(8);
    } catch (knowledgeError) {
      console.warn('[diagnosis] Verified Notion knowledge unavailable; continuing without it.', knowledgeError);
    }
    const knowledgeContext = verifiedGuidance.length
      ? `\n\nVERIFIED AGRICULTURAL KNOWLEDGE (use only when relevant; do not override image evidence):\n${verifiedGuidance.map((item) => `- ${item.topic}: ${item.guidance} Source: ${item.source || 'Not provided'} ${item.sourceUrl || ''}`).join('\n').slice(0, 6000)}`
      : '';
    const prompt = `You are a senior tea agronomist specializing in Ugandan tea cultivation (Camellia sinensis).
Carefully analyze the attached crop photo. Consider Blister Blight, Grey Blight, Brown Blight, Red Rust, Tea Mosquito Bug Damage, Red Spider Mite, nutrient deficiencies, and healthy tea leaves.
Context: ${context}${knowledgeContext}

LANGUAGE REQUIREMENT: Write every farmer-facing text field in ${language}. ${languageGuidance[language] || languageGuidance.English}
Keep established disease names recognizable; where useful, give a short local-language explanation beside the name. Keep explanations and instructions in the requested language. Avoid awkward literal translations, unnecessary English, mixed-language sentences, and invented local disease names. Use short, practical sentences a tea farmer can understand. Preserve numbers, units, and safety warnings accurately. If a precise local term is uncertain, explain the symptom plainly rather than inventing a word.
The 'severity' value must remain exactly Low, Medium, or High for app compatibility. The 'isHealthy' value must be true only when the plant is assessed as healthy; false otherwise.

Return JSON with:
- diseaseName: clear condition title in the requested language
- isHealthy: boolean
- affectedArea: affected plant part, in the requested language
- cause: concise explanation of the likely cause in the requested language; say when uncertain
- confidence: integer 0-100; do not overstate certainty
- severity: Low, Medium, or High (Low if healthy)
- recommendedAction: 1-2 natural, practical sentences in the requested language
- treatmentSteps: 3-5 specific, safe field steps in the requested language, suitable for Ugandan tea farmers
- followUpDays: integer days until re-inspection (7 High, 14 Medium, 21 Low)
If the image is unclear or not a tea plant, clearly say in the requested language that a reliable tea diagnosis cannot be made, set confidence low, and do not recommend a chemical treatment. Never invent symptoms, local terminology, pesticide names, or dosages. For chemical use, advise following the product label and local agricultural extension guidance. Before returning JSON, silently proofread every farmer-facing field for natural grammar, correct local-language usage, clarity, and consistency; rewrite any awkward or mixed-language phrasing. Do not expose this proofreading step.`;

    const models = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-4-neon'];
    let response: any = null;
    let lastError: any = null;

    for (const model of models) {
      try {
        response = await ai.models.generateContent({
          model,
          contents: [{ parts: [{ text: prompt }, { inlineData: { data: cleanBase64, mimeType } }] }],
          config: { responseMimeType: 'application/json', responseSchema: outputSchema },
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
