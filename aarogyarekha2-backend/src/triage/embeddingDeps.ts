import { makeOllamaEmbedder, type Embedder } from '../ai/embed.js';
import type { AiEnvValues } from '../ai/provider.js';
import type { OntologyIndex } from './ontologyIndex.js';
import { makePgOntology } from './ontologyIndex.js';
import type { PoolLike } from './persist.js';
import type { VectorStore } from './vectorStore.js';
import { makePgVectorStore } from './vectorStore.js';

export interface EmbeddingDeps { embedder: Embedder; vectorStore: VectorStore; ontology: OntologyIndex }

export function makeEmbeddingDeps(ai: Partial<AiEnvValues>, pool: PoolLike): EmbeddingDeps {
  const embedder = makeOllamaEmbedder(ai);
  return { embedder, vectorStore: makePgVectorStore(pool), ontology: makePgOntology(pool, embedder) };
}
