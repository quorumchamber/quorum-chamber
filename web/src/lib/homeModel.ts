// A model that already runs on the visitor's own computer, asked straight from the page: llama-server, LM Studio and the like all
// speak OpenAI's format on a local port. Nothing about it passes through us.

export const PORT = 'http://localhost:8080/v1';
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** "localhost:1234" or a whole address, as the start of its API. Only this computer: anything else is null. */
export function addressOf(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `http://${t}`);
    if (!/^https?:$/.test(u.protocol) || !HERE.test(u.hostname) || u.username || u.password) return null;
    const path = u.pathname.replace(/\/(chat\/completions|completions|models)?\/*$/, '');
    return `${u.origin}${path || '/v1'}`;
  } catch { return null; }
}

/** A model's name without the folder and the file ending: servers often call it by the path of its file. */
export const nameOf = (id: string) => id.split(/[\\/]/).pop()!.replace(/\.gguf$/i, '').replace(/-0+1-of-\d+$/, '') || id;

/** What a model says besides its answer: thinking out loud, and the stars for bold. */
export const answerOf = (text: string) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/^[\s\S]*<\/think>/, '').trim();

/** Why nothing came back. `closed`: something is there and doesn't let web pages in. `away`: nothing answers this tab. */
export class HomeError extends Error { constructor(readonly why: 'closed' | 'away' | 'empty' | 'said', message = why as string) { super(message); } }

export async function modelsAt(base: string, signal?: AbortSignal): Promise<string[]> {
  let r: Response;
  try { r = await fetch(`${base}/models`, { signal }); } catch (e) {
    if (signal?.aborted) throw e;
    // A page can't read a refusal, but it can tell a server that is there from one that isn't.
    const there = await fetch(`${base}/models`, { mode: 'no-cors', signal }).then(() => true, () => false);
    throw new HomeError(there ? 'closed' : 'away');
  }
  if (!r.ok) throw new HomeError('said', `it answered ${r.status}`);
  const d = await r.json().catch(() => null) as { data?: { id?: unknown }[] } | null, ids = (d?.data ?? []).flatMap((m) => (typeof m?.id === 'string' && !/embed/i.test(m.id) ? [m.id] : []));
  if (!ids.length) throw new HomeError('empty');
  return ids;
}

type Msg = { role: 'system' | 'user'; content: string };
/** One answer, whole. Models that can think first are asked not to; a server that doesn't know the setting is asked without it. */
export async function askHome(base: string, model: string, messages: Msg[], maxTokens: number, signal?: AbortSignal): Promise<string> {
  const send = (more: object) => fetch(`${base}/chat/completions`, { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0, stream: false, ...more }) });
  let r = await send({ chat_template_kwargs: { enable_thinking: false } });
  if (r.status === 400 || r.status === 422) r = await send({});
  if (!r.ok) throw new HomeError('said', `it answered ${r.status}`);
  const d = await r.json() as { choices?: { message?: { content?: string | null } }[] };
  return answerOf(d.choices?.[0]?.message?.content ?? '');
}
