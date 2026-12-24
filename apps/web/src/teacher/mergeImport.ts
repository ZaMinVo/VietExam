import type { Question } from "@vietexam/core/schema";

/**
 * Gộp tệp vào kho đang mở. Câu trùng nhận nội dung mới nhưng giữ cờ "giữ thứ tự phương án" đang có
 * (người dùng chỉnh trong Kho câu hỏi) và những trường tùy chọn mà tệp mới không có (chương, mức độ, lời giải).
 */
export function mergeImported(existing: Question[], incoming: Question[]) {
  const byId = new Map(existing.map((q) => [q.id, q]));
  let addedCount = 0;
  const saved = incoming.map((q) => {
    const old = byId.get(q.id);
    if (!old) addedCount++;
    const next = old ? { ...old, ...q, keep_option_order: old.keep_option_order } : q;
    byId.set(q.id, next);
    return next;
  });
  return { merged: Array.from(byId.values()), saved, addedCount };
}
