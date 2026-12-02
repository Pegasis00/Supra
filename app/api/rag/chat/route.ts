import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import OpenAI from 'openai';
import { guardChatSql } from '@/lib/rag/sql-guard';
import { compactSchema, safeTurns, modelToolContent, exactBillNumber, exactProductMatch, type ProductMatch } from '@/lib/rag/context';
import { systemBase } from '@/lib/rag/prompt';

export const runtime = 'nodejs';
export const maxDuration = 60;
type Provider = { id: 'nvidia'; name: string; model: string; client: OpenAI };
type ToolInfo = { sql: string; rows: unknown };
let schemaCache: Promise<string> | null = null;
let schemaCachedAt = 0;

function models(): Provider[] {
  if (!process.env.OPENROUTER_API_KEY) return [];
  return [{ id: 'nvidia', name: 'NVIDIA', model: process.env.OPENROUTER_CHAT_MODEL || 'nvidia/nemotron-3.5-super-vl', client: new OpenAI({ apiKey: process.env.OPENROUTER_API_KEY, baseURL: 'https://openrouter.ai/api/v1', timeout: 25000, maxRetries: 0 }) }];
}
const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  { type: 'function', function: { name: 'run_sql', description: 'Run one read-only SELECT against approved v_* analytics views. Resolve named parties or products first.', parameters: { type: 'object', properties: { q: { type: 'string', description: 'One SELECT or WITH query using only documented analytics views.' } }, required: ['q'], additionalProperties: false } } },
  { type: 'function', function: { name: 'find_party', description: 'Resolve a customer or supplier name, including likely typos.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } } },
  { type: 'function', function: { name: 'find_product', description: 'Resolve a product name or alias, including likely typos.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } } },
];
function client(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('Sign in to use Ask Supra.');
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { autoRefreshToken: false, persistSession: false } });
}
function schema(db: ReturnType<typeof client>) {
  if (Date.now() - schemaCachedAt > 300_000) schemaCache = null;
  if (!schemaCache) {
    schemaCachedAt = Date.now();
    schemaCache = Promise.resolve(db.rpc('chat_schema_description')).then(({data,error})=>{
      if(error) throw new Error(`Database chat setup is incomplete: ${error.message}`);
      return compactSchema(data);
    }).catch(error=>{schemaCache=null;throw error;});
  }
  return schemaCache;
}
async function invoke(db: ReturnType<typeof client>, name: string, args: Record<string, unknown>, executed: ToolInfo[], signal: AbortSignal) {
  if (name === 'find_party' || name === 'find_product') {
    const q = String(args.query ?? '').slice(0,160);
    const { data, error } = await db.rpc(name, { q }).abortSignal(signal);
    if (error) throw new Error(error.message);
    return data;
  }
  if (name === 'run_sql') {
    const q = String(args.q ?? '');
    const { data, error } = await db.rpc('chat_run_sql', { q }).abortSignal(signal);
    if (error) throw new Error(error.message);
    executed.push({ sql: q, rows: data });
    return data;
  }
  throw new Error('Unknown Ask Supra tool.');
}

export async function GET() {
  return NextResponse.json({ providers: models().map(({ id, name, model }) => ({ id, name, model })), sqlAvailable: true });
}

export async function POST(req: NextRequest) {
  let db: ReturnType<typeof client>;
  try { db = client(req); } catch { return NextResponse.json({ error: 'Sign in to use Ask Supra.' }, { status: 401 }); }
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: 'Sign in to use Ask Supra.' }, { status: 401 });
  let body: { question?: unknown; history?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question || question.length > 1000) return NextResponse.json({ error: 'Enter a question between 1 and 1000 characters.' }, { status: 400 });
  const configuredProviders = models();

  const executed: ToolInfo[] = [];
  const abort = new AbortController();
  const signal = AbortSignal.any([req.signal, abort.signal, AbortSignal.timeout(50_000)]);
  let closed = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    const send = (event: string, data: unknown) => { if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); };
    void (async () => {
      try {
        // Fast path: exact invoice number lookup does not call a model.
        const timeish=/\b(last|previous|month|year|week|yesterday|today|historical|history|before|\d{4})\b/i.test(question)
          || /\b(pichhle?|pichhala|kal|mahine|mahina|maheena|aaj|purana)\b/i.test(question)
          || /[\u0900-\u097f]/.test(question);
        const exact = exactBillNumber(question);
        if (exact) {
          const sql = `select id,bill_no,bill_date,party_name,total,is_cancelled,financial_year from v_sales_bills where bill_no = ${Number(exact)} order by bill_date desc limit 2`;
          const { data, error } = await db.rpc('chat_run_sql', { q: guardChatSql(sql) }).abortSignal(signal); if (error) throw new Error(error.message);
          executed.push({ sql, rows: data });
          const row = Array.isArray(data) ? data[0] as Record<string,unknown> | undefined : undefined;
          if (!row) send('delta',{text:`I couldn't find sales bill ${exact}.`});
          else if (Array.isArray(data) && data.length > 1) {
            send('delta', { text: `Sales bill ${exact} appears in multiple financial years. Which financial year do you mean?\n${data.map((bill: Record<string, unknown>) => `- ${bill.financial_year}: ${bill.party_name} · ${bill.bill_date}`).join('\n')}` });
          }
          else {
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(row.id))) throw new Error('Invalid bill record.');
            const itemSql = `select position, product_name, quantity, rate, gst_rate, line_total from v_sales_lines where invoice_id = '${String(row.id)}' order by position`;
            const lines = await db.rpc('chat_run_sql',{q:guardChatSql(itemSql)}).abortSignal(signal); if(lines.error) throw new Error(lines.error.message); executed.push({sql:itemSql,rows:lines.data});
            const items = Array.isArray(lines.data) ? lines.data as Record<string,unknown>[] : [];
            const rupees = (n:unknown) => `₹${Number(n ?? 0).toLocaleString('en-IN')}`;
            send('delta',{text:`Bill ${row.bill_no} · ${row.party_name} · ${row.bill_date}${row.is_cancelled?' · Cancelled':''}\n${items.map(it=>`${it.product_name} — ${it.quantity} × ${rupees(it.rate)}`).join('\n')}\nTotal: ${rupees(row.total)}${items.length >= 200 ? '\nItem listing reached the 200-row limit; additional items may exist.' : ''}`});
          }
          send('meta',{model:'SQL fast path',tools:executed,links:Array.isArray(data)?data:[]}); send('done',{}); return;
        }
        const stockQuestion=timeish || question.length > 60 ? undefined : question.match(/^(?:stock|inventory)\s+(?:of|for|in)\s+(.+?)\s*\??$/i)?.[1]?.trim();
        if(stockQuestion){
          const resolved=await db.rpc('find_product',{q:stockQuestion}).abortSignal(signal); if(resolved.error) throw new Error(resolved.error.message);
          const matches = (Array.isArray(resolved.data) ? resolved.data : []) as ProductMatch[];
          executed.push({ sql: 'find_product lookup', rows: matches });
          const product = exactProductMatch(stockQuestion, matches);
          if(!product){
            send('delta',{text:matches.length ? `Please confirm the exact product; similar names can have different stock:\n${matches.slice(0,5).map(match => `- ${match.name}`).join('\n')}` : `I couldn't find a product matching “${stockQuestion}”.`});
            send('meta',{model:'SQL fast path',tools:executed,links:[]});send('done',{});return;
          }
          if (!product.track_stock) {
            send('delta', { text: `Stock is not tracked for ${product.name}.` });
            send('meta', { model: 'SQL fast path', tools: executed, links: [] }); send('done', {}); return;
          }
          const id=String(product.id); if(!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('The product lookup returned an invalid record.');
          const sql=`select name,current_stock from v_product_summary where id = '${id}' limit 1`;
          const stock=await db.rpc('chat_run_sql',{q:guardChatSql(sql)}).abortSignal(signal); if(stock.error) throw new Error(stock.error.message); executed.push({sql,rows:stock.data});
          const row=Array.isArray(stock.data)?stock.data[0] as Record<string,unknown>|undefined:undefined;
          send('delta',{text:row?`${row.name}: ${Number(row.current_stock).toLocaleString('en-IN')} units in stock.`:'No stock record was found for that product.'});
          send('meta',{model:'SQL fast path',tools:executed,links:[]});send('done',{});return;
        }
        if (!configuredProviders.length) throw new Error('AI answers are not configured. Simple bill-number and exact product stock lookups are available.');
        const schemaText = await schema(db);
        const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
          { role:'system', content:`${systemBase}\nToday's date: ${today}.\nAnalytics schema and column comments: ${schemaText}` },
          ...safeTurns(body.history).map(turn=>({role:turn.role,content:turn.content} as OpenAI.Chat.Completions.ChatCompletionMessageParam)),
          {role:'user',content:question},
        ];
        const provider=configuredProviders[0]; let finalText='';
        let callCount=0;
        let successfulTools=0;
        while (callCount < 3) {
            const request = { model:provider.model,messages,tools,tool_choice:callCount === 0 ? 'required' : 'auto',temperature:0.1,max_tokens:700,reasoning:{ enabled:false } } as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
            const response = await provider.client.chat.completions.create(request, { signal });
            if (response.choices[0]?.finish_reason === 'length') throw new Error('The answer exceeded its size limit. Please narrow the question.');
            const message=response.choices[0]?.message; if(!message) throw new Error(`${provider.name} returned an empty response.`);
            if(!message.tool_calls?.length) {
              if (!successfulTools) throw new Error('No successful record lookup was returned. Please try a more specific question.');
              finalText=message.content ?? ''; break;
            }
            const allowedCalls=message.tool_calls.slice(0,3-callCount);
            messages.push({...message,tool_calls:allowedCalls});
            for(const call of allowedCalls) {
              if(call.type!=='function') continue;
              callCount++;
              let args:Record<string,unknown>={};
              let result:unknown;
              try {
                args=JSON.parse(call.function.arguments || '{}') as Record<string,unknown>;
                if(call.function.name==='run_sql') args.q=guardChatSql(String(args.q ?? ''));
                result=await invoke(db,call.function.name,args,executed,signal);
                successfulTools++;
              } catch(e) {
                const message=e instanceof Error?e.message.slice(0,300):'Tool failed.';
                result={error:message,hint:'Correct the tool input using only the documented analytics views and columns, then try again.'};
                if(call.function.name==='run_sql' && typeof args.q==='string' && !executed.some(item=>item.sql===args.q)) executed.push({sql:args.q,rows:{error:message}});
              }
              messages.push({role:'tool',tool_call_id:call.id,content:modelToolContent(result)});
            }
        }
        if(!finalText) {
            if (!successfulTools) throw new Error('The record lookups failed. Please retry with a more specific question.');
            const request = { model:provider.model,messages,temperature:0.1,max_tokens:700,stream:true,reasoning:{ enabled:false } } as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming;
            const completion=await provider.client.chat.completions.create(request, { signal });
            for await (const chunk of completion) {
              if (chunk.choices[0]?.finish_reason === 'length') throw new Error('The answer exceeded its size limit. Please narrow the question.');
              const part=chunk.choices[0]?.delta?.content;
              if(typeof part==='string'&&part){finalText+=part;send('delta',{text:part});}
            }
        } else send('delta',{text:finalText});
        if(!finalText) send('delta',{text:'I could not form an answer from the available records.'});
        const links=executed.flatMap(tool=>{
          const rows=Array.isArray(tool.rows)?tool.rows.filter(row=>row&&typeof row==='object') as Record<string,unknown>[]:[];
          if(tool.sql.toLowerCase().includes('v_sales_bills')) return rows.filter(row=>typeof row.id==='string'&&'bill_no' in row).map(row=>({id:row.id,bill_no:row.bill_no,bill_date:row.bill_date,party_name:row.party_name}));
          if(tool.sql.toLowerCase().includes('v_sales_lines')) return rows.filter(row=>typeof row.invoice_id==='string').map(row=>({id:row.invoice_id,bill_no:row.invoice_no}));
          if(tool.sql.toLowerCase().includes('v_purchase_bills')) return rows.filter(row=>typeof row.id==='string'&&'bill_no' in row).map(row=>({id:row.id,bill_no:row.bill_no,bill_date:row.bill_date,party_name:row.party_name,kind:'purchase'}));
          if(tool.sql.toLowerCase().includes('v_purchase_lines')) return rows.filter(row=>typeof row.purchase_bill_id==='string').map(row=>({id:row.purchase_bill_id,bill_no:row.bill_no,kind:'purchase'}));
          return [];
        }).filter((row,index,all)=>all.findIndex(other=>other.id===row.id)===index);
        send('meta',{model:`${provider.name} · ${provider.model}`,tools:executed,links});
        send('done',{});
      } catch(error) {
        const message = signal.aborted ? 'Ask Supra timed out. Try a more specific question.'
          : error instanceof OpenAI.APIError ? (error.status === 429 ? 'The answer service is busy. Please retry shortly.' : 'The answer service could not complete this request. Please retry.')
            : error instanceof Error ? error.message.slice(0,400) : 'Ask Supra request failed.';
        send('error',{message}); send('done',{});
      }
      finally { if (!closed) { closed = true; controller.close(); } }
    })();
  }, cancel() { closed = true; abort.abort(); }});
  return new Response(stream,{headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive'}});
}
