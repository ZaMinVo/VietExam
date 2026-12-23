// Draws the questions of an exam from a chapter × level matrix; the result goes to mixExam.
import { createRng } from "../rng";
import type { BlueprintCell, Question, QuestionId } from "../schema";

export interface Shortfall {
  chapter?: string;
  level?: BlueprintCell["level"];
  requested: number;
  available: number;
}

export type BlueprintResult = { ok: true; question_ids: QuestionId[] } | { ok: false; shortfalls: Shortfall[] };

const cellKey = (cell: { chapter?: string; level?: string }) => JSON.stringify([cell.chapter ?? null, cell.level ?? null]);

/**
 * Same questions, matrix and seed give the same draw, whatever the order of the bank.
 * A short cell is reported, never filled from another one.
 */
export function drawByBlueprint(bank: readonly Question[], cells: readonly BlueprintCell[], seed: string): BlueprintResult {
  if (cells.some((c) => !Number.isInteger(c.count) || c.count < 0)) throw new RangeError("each count must be a whole number");
  if (new Set(cells.map(cellKey)).size !== cells.length) throw new RangeError("the matrix lists a cell twice");
  if (!cells.some((c) => c.count > 0)) throw new RangeError("the matrix asks for no question");

  const pools = new Map<string, QuestionId[]>();
  for (const question of bank) {
    if (question.type !== "single") continue;
    const key = cellKey(question);
    const pool = pools.get(key);
    if (pool) pool.push(question.id);
    else pools.set(key, [question.id]);
  }

  const shortfalls: Shortfall[] = [];
  const question_ids: QuestionId[] = [];
  for (const { count, ...cell } of cells) {
    const pool = (pools.get(cellKey(cell)) ?? []).sort();
    if (pool.length < count) {
      shortfalls.push({ ...cell, requested: count, available: pool.length });
      continue;
    }
    const rng = createRng(JSON.stringify([seed, cellKey(cell)]));
    for (let i = 0; i < count; i++) {
      const j = i + rng.nextInt(pool.length - i);
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
      question_ids.push(pool[i]!);
    }
  }
  return shortfalls.length ? { ok: false, shortfalls } : { ok: true, question_ids };
}
