import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

type Req = { method?: string; body?: unknown };
type Res = {
  status: (code: number) => Res;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const inputSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  language: z.enum(['English', 'Luganda', 'Runyankore', 'Swahili']).default('English'),
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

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
    const languageInstruction: Record<string, string> = {
      English: 'Speak in clear, natural English.',
      Luganda: 'Speak in natural Luganda (Ganda) as used in Uganda. Do not speak in English or Swahili.',
      Runyankore: 'Speak in Runyankore as used in western Uganda, not Luganda. Preserve Runyankore wording and pronunciation. If a word is unfamiliar, pronounce it as written rather than switching languages.',
      Swahili: 'Speak in natural East African Kiswahili.',
    };

    // Gemini 3.8 TTS is served through the Interactions API, not generateContent.
    // Its request schema uses generation_config.speech_config with a voice array.
    const interaction = await ai.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [{
        type: 'user_input',
        content: [{
          type: 'text',
          text: `Read the following farmer guidance aloud. ${languageInstruction[language]} If the supplied text is in another language, translate it faithfully into ${language} before speaking. Keep the meaning, disease names, numbers, and safety instructions accurate. Use a calm, clear, reassuring voice and a moderate pace. Do not announce headings or add commentary.\n\nTEXT:\n${text}`,
          annotations: [{
            type: 'speech_metadata',
            style: 'calm, clear, reassuring, moderate pace',
          }],
        }],
      }],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ voice: 'Kore' }],
      },
    });

    const audioBase64 = interaction.output_audio?.data;
    if (!audioBase64) {
      throw new Error('The voice model returned no audio data.');
    }

    return res.status(200).json({
      audioBase64,
      mimeType: 'audio/wav',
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
