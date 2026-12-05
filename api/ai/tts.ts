import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

type Req = { method?: string; body?: unknown };
type Res = {
  status: (code: number) => Res;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const inputSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  language: z.enum(['English', 'Luganda', 'Runyankore', 'Swahili']).default('English'),
});

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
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
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid audio request.' });
  }
  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({ error: 'Voice generation is not configured. Add GEMINI_API_KEY to the Vercel project and redeploy.' });
  }

  try {
    const { text, language } = parsed.data;
    let spokenScript = text;

    if (language !== 'English') {
      const translationPrompt = `Ensure the following tea farming treatment guidance is written naturally in ${language} for a Ugandan tea farmer. If it is not already in ${language}, translate it accurately; if it is already in ${language}, keep it natural and clear for spoken delivery (max 160 words). Return only the spoken text.\n\n${text}`;
      for (const modelName of ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']) {
        try {
          const translation = await ai.models.generateContent({
            model: modelName,
            contents: translationPrompt,
          });
          if (translation.text?.trim()) {
            spokenScript = translation.text.trim();
            break;
          }
        } catch {
          // Try fallback translation model
        }
      }
    }

    const languageStyle: Record<string, string> = {
      English: 'Speak clearly and naturally in English.',
      Luganda: 'Use natural Luganda (Ganda) pronunciation.',
      Runyankore: 'Use natural Runyankore pronunciation from western Uganda.',
      Swahili: 'Use natural East African Kiswahili pronunciation.',
    };

    const ttsResponse = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: spokenScript,
              speechMetadata: {
                style: `Warm, clear, reassuring agricultural extension advisor. ${languageStyle[language]}`,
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

    const audioBase64 = ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!audioBase64) {
      throw new Error('The voice model returned no audio data.');
    }

    return res.status(200).json({
      audioBase64,
      mimeType: 'audio/wav',
      translatedText: spokenScript,
    });
  } catch (error: any) {
    console.error('[tts] Speech generation failed:', error);
    const message = String(error?.message || '').toLowerCase();
    const status = error?.status || error?.statusCode;
    const temporary = status === 429 || status === 503 || message.includes('quota') || message.includes('unavailable') || message.includes('overloaded');
    return res.status(temporary ? 503 : 502).json({
      error: temporary
        ? 'Voice generation is busy. Please try again shortly.'
        : 'Voice generation could not complete. Please try again.',
    });
  }
}
