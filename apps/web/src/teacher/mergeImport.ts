import type { Question } from "@vietexam/core/schema";

/**
 * Gộp tệp vào kho đang mở. Câu trùng nhận nội dung mới, nhưng tệp để trống hoặc không có cột nào
 * thì trường đó giữ giá trị đang có (chủ đề, chương, mức độ, lời giải). Cờ "giữ thứ tự phương án"
 * bật khi tệp yêu cầu; tệp không tắt được cờ đang bật.
 */
export function mergeImported(existing: Question[], incoming: Question[]) {
  const byId = new Map(existing.map((q) => [q.id, q]));
  let addedCount = 0;
  const saved = incoming.map((q) => {
    const old = byId.get(q.id);
    if (!old) addedCount++;
    const next = old
      ? { ...old, ...q, topic: q.topic || old.topic, keep_option_order: q.keep_option_order || old.keep_option_order }
      : q;
    byId.set(q.id, next);
    return next;
  });
  return { merged: Array.from(byId.values()), saved, addedCount };
}
