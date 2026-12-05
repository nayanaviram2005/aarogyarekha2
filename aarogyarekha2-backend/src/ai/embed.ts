import { AiError, DEFAULT_LOCAL_URL, postJson, type AiEnvValues } from './provider.js';

export const DEFAULT_EMBED_MODEL = 'nomic-embed-text';
export type EmbedKind = 'query' | 'document';
export interface Embedder { name: 'local'; model: string; embed(texts: string[], kind: EmbedKind): Promise<number[][]> }

const PREFIX: Record<EmbedKind, string> = { query: 'classification: ', document: 'classification: ' };
const BATCH = 32;

export function makeOllamaEmbedder(env: Partial<AiEnvValues>, fetchImpl: typeof fetch = fetch): Embedder {
  const model = env.LOCAL_EMBED_MODEL?.trim() || DEFAULT_EMBED_MODEL;
  const root = (env.LOCAL_AI_URL?.trim() || DEFAULT_LOCAL_URL).replace(/\/+$/, '').replace(/\/v1$/, '');
  return {
    name: 'local', model,
    embed: async (texts, kind) => {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const part = texts.slice(i, i + BATCH);
        const j = await postJson(fetchImpl, `${root}/api/embed`, {}, { model, input: part.map(t => PREFIX[kind] + t) }, kind === 'document' ? 60000 : 8000, 0) as { embeddings?: unknown };
        const e = j.embeddings;
        if (!Array.isArray(e) || e.length !== part.length || e.some(v => !Array.isArray(v) || v.length === 0 || v.some(x => typeof x !== 'number'))) throw new AiError('bad_response', 'The local embedding model sent a reply that could not be used.');
        out.push(...(e as number[][]));
      }
      return out;
    },
  };
}
