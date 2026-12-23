// BM25 keyword search over the question bank (plan 1.3, ADR 0002 §2).
// Matching ignores case, punctuation and Unicode form. Vietnamese accents are significant.

import type { Question, SearchHit } from "../schema";

const K1 = 1.2;
const B = 0.75;

export interface SearchIndex {
  docs: { id: string; topic: string; length: number }[];
  /** term → [document number, occurrences] */
  postings: Map<string, [number, number][]>;
  averageLength: number;
}

const tokens = (value: string): string[] =>
  value.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const foldTopic = (value: string) => value.normalize("NFC").trim().toLowerCase();
const byId = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

/** Indexes the stem, options and tags of every question. */
export function buildIndex(questions: Question[]): SearchIndex {
  const postings: SearchIndex["postings"] = new Map();
  let total = 0;
  const docs = questions.map((question, doc) => {
    const terms = tokens(
      [...question.stem, ...question.options.flatMap((o) => o.content)]
        .map((b) => b.text)
        .concat(question.tags)
        .join(" "),
    );
    const counts = new Map<string, number>();
    for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const [term, count] of counts) {
      const list = postings.get(term);
      if (list) list.push([doc, count]);
      else postings.set(term, [[doc, count]]);
    }
    total += terms.length;
    return { id: question.id, topic: foldTopic(question.topic), length: terms.length };
  });
  return { docs, postings, averageLength: total / (docs.length || 1) };
}

/**
 * Hits sorted by score, ties by question_id. An empty query lists the whole `topic`,
 * or returns nothing when no topic is given.
 */
export function search(index: SearchIndex, query: string, { topic }: { topic?: string } = {}): SearchHit[] {
  const wanted = topic ? foldTopic(topic) : "";
  const inTopic = (doc: number) => !wanted || index.docs[doc]!.topic === wanted;
  const terms = [...new Set(tokens(query))];

  const found = new Map<number, SearchHit>();
  if (terms.length === 0 && wanted) {
    index.docs.forEach((d, doc) => {
      if (inTopic(doc)) found.set(doc, { question_id: d.id, score: 0, matched_terms: [] });
    });
  }
  for (const term of terms) {
    const list = index.postings.get(term) ?? [];
    const idf = Math.log(1 + (index.docs.length - list.length + 0.5) / (list.length + 0.5));
    for (const [doc, count] of list) {
      if (!inTopic(doc)) continue;
      const { id, length } = index.docs[doc]!;
      let hit = found.get(doc);
      if (!hit) found.set(doc, (hit = { question_id: id, score: 0, matched_terms: [] }));
      hit.score += (idf * count * (K1 + 1)) / (count + K1 * (1 - B + (B * length) / index.averageLength));
      hit.matched_terms.push(term);
    }
  }
  return [...found.values()].sort((x, y) => y.score - x.score || byId(x.question_id, y.question_id));
}
