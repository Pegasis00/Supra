import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import OpenAI from 'openai';
import * as CanvasModule from '@napi-rs/canvas';
import { convert as pdfToImages } from 'pdf-img-convert';
import { normalizeExtraction, validExtraction, parseModelJson } from '@/lib/purchase-extraction';

export const runtime = 'nodejs';
const extractionModel = process.env.OPENROUTER_EXTRACTION_MODEL ?? 'nvidia/nemotron-3.5-super-vl';
const maxBytes = 10 * 1024 * 1024;
const allowed = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

export async function GET() {
  return NextResponse.json({
    nvidia: { configured: Boolean(process.env.OPENROUTER_API_KEY), model: extractionModel },
  });
}

const extractionPrompt = 'Read this supplier bill and return ONLY compact valid JSON. Copy only visible facts; never guess; use null when absent. Date: YYYY-MM-DD. Preserve printed taxes. Fields: supplier_name, supplier_mobile, supplier_gstin, supplier_address, supplier_invoice_number, purchase_date, purchase_order_number, challan_number, items[{description,hsn,quantity,unit,unit_rate,discount,line_total,gst_rate,cgst,sgst,igst}], subtotal, tax_total, round_off, grand_total. Use numbers for numeric fields. discount is a percentage from 0 to 100, never a currency amount; use null if its basis is unclear. No markdown, explanation, or extra keys.';

const extractionResponseFormat = { type: 'json_object' as const };

async function renderFirstPdfPageAsJpeg(bytes: Buffer): Promise<Buffer> {
  const CanvasElement = (CanvasModule as unknown as { CanvasElement: { prototype: { toBuffer: (...args: any[]) => Buffer; __supraDefaultPng?: boolean } } }).CanvasElement;
  const canvasPrototype = CanvasElement.prototype as unknown as { toBuffer: (...args: any[]) => Buffer; __supraDefaultPng?: boolean };
  if (!canvasPrototype.__supraDefaultPng) {
    const originalToBuffer = canvasPrototype.toBuffer;
    canvasPrototype.toBuffer = function (type: string = 'image/png', ...args: any[]) { return originalToBuffer.call(this, type, ...args); };
    canvasPrototype.__supraDefaultPng = true;
  }
  const pages = await pdfToImages(bytes, { page_numbers: [1], scale: 2 });
  if (!pages[0]) throw new Error('This PDF has no readable first page.');
  const { loadImage, createCanvas } = CanvasModule as typeof import('@napi-rs/canvas');
  const image = await loadImage(Buffer.from(pages[0]));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas.toBuffer('image/jpeg', 0.92);
}

export async function POST(req: NextRequest) {
  const authorization = req.headers.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });

  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: 'Send a valid multipart file upload.' }, { status: 400 }); }
  const file = form.get('file');
  if (!(file instanceof File) || !allowed.has(file.type) || file.size < 1 || file.size > maxBytes)
    return NextResponse.json({ error: 'Choose a PDF, JPEG, PNG, or WebP file up to 10 MB.' }, { status: 400 });

  const key = process.env.OPENROUTER_API_KEY ?? '';
  const model = extractionModel;
  if (!key) return NextResponse.json({ error: 'NVIDIA extraction through OpenRouter is not configured. Add OPENROUTER_API_KEY on the server.' }, { status: 503 });

  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const image = file.type === 'application/pdf' ? await renderFirstPdfPageAsJpeg(bytes) : bytes;
    const mimeType = file.type === 'application/pdf' ? 'image/jpeg' : file.type;
    const openrouter = new OpenAI({ baseURL: 'https://openrouter.ai/api/v1', apiKey: key, timeout: 60_000, maxRetries: 0 });
    const completionRequest = {
      model, temperature: 0.1, max_tokens: 4096,
      response_format: extractionResponseFormat,
      reasoning: { enabled: false },
      messages: [{ role: 'user', content: [
        { type: 'text', text: extractionPrompt },
        { type: 'image_url', image_url: { url: `data:${mimeType};base64,${image.toString('base64')}` } },
      ] }],
    } as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
    const completion = await openrouter.chat.completions.create(completionRequest, { signal: controller.signal });
    const message = completion.choices[0]?.message;
    const content: unknown = message?.content;
    const raw = typeof content === 'string' ? content : Array.isArray(content) ? content.map((part: unknown) => part && typeof part === 'object' && 'text' in part && typeof part.text === 'string' ? part.text : '').join('\n') : '';
    if (!raw) throw new Error(`Model returned no structured content${completion.choices[0]?.finish_reason ? ` (finish reason: ${completion.choices[0].finish_reason})` : ''}.`);
    const parsed = normalizeExtraction(parseModelJson(raw));
    if (!validExtraction(parsed)) throw new Error('Model returned an unexpected bill structure.');
    return NextResponse.json({ ...parsed, source_filename: file.name, extraction: { method: 'nvidia_vision', model, extracted_at: new Date().toISOString(), review_status: 'pending', schema_version: '1.0' } });
  } catch (error) {
    const status = typeof error === 'object' && error && 'status' in error ? Number((error as { status?: number }).status) : undefined;
    const providerDetail = error instanceof Error
      ? error.message.replaceAll(key, '[redacted]').replace(/sk-or-v1-[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 320)
      : '';
    const message = error instanceof Error && error.name === 'AbortError' ? 'NVIDIA request timed out.'
      : status === 429 ? 'NVIDIA rate limit reached. Try again shortly.'
        : status ? `NVIDIA request failed (${status}). ${providerDetail}`
          : error instanceof Error && (error.message.includes('PDF has no readable') || error.message.includes('JSON') || error.message.includes('unexpected bill structure')) ? `NVIDIA extraction failed: ${error.message}`
            : `Could not extract the bill with NVIDIA: ${providerDetail || 'the provider returned an unsupported response.'}`;
    return NextResponse.json({ error: message }, { status: 502 });
  } finally { clearTimeout(timer); }
}
