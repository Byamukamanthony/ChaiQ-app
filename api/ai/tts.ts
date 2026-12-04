import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

type Req = { method?: string; body?: unknown };
type Res = {
  status: (code: number) => Res;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const inputSchema = z.object({
  text: z.string().trim().min(1).max(2400),
  language: z.enum(['English', 'Luganda', 'Runyankore', 'Swahili']).default('English'),
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * bitsPerSample / 8;
  const blockAlign = channels * bitsPerSample / 8;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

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

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [{
        role: 'user',
        parts: [{
          text: `Read the following farmer guidance aloud. ${languageInstruction[language]} If the supplied text is in another language, translate it faithfully into ${language} before speaking. Keep the meaning, disease names, numbers, and safety instructions accurate. Use a calm, clear, reassuring voice and a moderate pace. Do not announce headings or add commentary.\n\nTEXT:\n${text}`,
        }],
      }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    });

    const parts = response.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((part: any) => part.inlineData?.data);
    if (!audioPart?.inlineData?.data) {
      throw new Error('The voice model returned no audio data.');
    }

    const encoded = String(audioPart.inlineData.data);
    const mimeType = String(audioPart.inlineData.mimeType || 'audio/pcm').toLowerCase();
    const audioBuffer = Buffer.from(encoded, 'base64');
    const wavBuffer = mimeType.includes('wav') ? audioBuffer : pcmToWav(audioBuffer);

    return res.status(200).json({
      audioBase64: wavBuffer.toString('base64'),
      mimeType: 'audio/wav',
    });
  } catch (error: any) {
    console.error('[tts] Speech generation failed:', error);
    const message = String(error?.message || '').toLowerCase();
    const status = error?.status || error?.statusCode;
    const temporary = status === 429 || status === 503 || message.includes('quota') || message.includes('unavailable');
    return res.status(temporary ? 503 : 502).json({
      error: temporary
        ? 'Voice generation is busy. Please try again shortly.'
        : 'Voice generation could not complete. Please try again.',
    });
  }
}
