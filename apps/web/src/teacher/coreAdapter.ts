// Lớp adapter mỏng theo đúng chữ ký ADR 0002 §2 trong khi chờ Lin merge
// importCsv, mixExam, exportExam, findDuplicates, buildIndex, search vào @vietexam/core.
// Khi các hàm thật sẵn sàng, chỉ cần thay thân hàm ở đây — giao diện không phải đổi.

import { createRng } from "@vietexam/core/rng";
import type {
  AnswerKey,
  DuplicatePair,
  ExamVariant,
  MixConfig,
  OptionId,
  ParseWarning,
  Question,
  QuestionId,
  RichBlock,
  SearchHit,
} from "@vietexam/core/schema";

export const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const MAX_DOCX_BYTES = 20 * 1024 * 1024;

export interface ImportResult {
  questions: Question[];
  warnings: ParseWarning[];
}

export interface MixResult {
  variants: ExamVariant[];
  answerKey: AnswerKey;
}

export const SAMPLE_CSV_NAME = "de-mau-vat-ly-12.csv";

export const SAMPLE_CSV_TEXT = [
  "type,topic,stem,option_a,option_b,option_c,option_d,correct,keep_option_order,tags,has_media,has_ole_equation",
  'single,Dao động cơ,"Một con lắc lò xo dao động điều hòa với tần số góc ω. Chu kỳ dao động T là?","T = 2π/ω","T = ω/(2π)","T = 2πω","T = 1/ω",A,false,"co-ban;chu-ky",false,false',
  'single,Dao động cơ,"Trong dao động điều hòa, đại lượng nào không đổi theo thời gian?","Biên độ","Li độ","Vận tốc","Gia tốc",A,false,"ly-thuyet",false,false',
  'single,Sóng cơ,"Bước sóng λ là khoảng cách giữa hai điểm gần nhau nhất trên phương truyền sóng mà dao động:","Cùng pha","Ngược pha","Vuông pha","Lệch pha π/4",A,false,"song-co",false,false',
  'single,Sóng cơ,"Sóng cơ truyền được trong các môi trường nào sau đây?","Rắn","Lỏng","Khí","Tất cả các đáp án trên đều đúng",D,true,"giu-thu-tu",false,false',
  'single,Điện xoay chiều,"Đơn vị của cảm kháng ZL trong mạch điện xoay chiều là:","Ôm (Ω)","Hăng-ri (H)","Fara (F)","Vôn (V)",A,false,"don-vi",false,false',
  'single,Điện xoay chiều,"Quan sát đồ thị u(t) và i(t) trong hình bên, mạch đang ở trạng thái:","Cộng hưởng điện","Cảm kháng lớn hơn dung kháng","Dung kháng lớn hơn cảm kháng","Thuần điện trở",A,false,"do-thi",true,true',
  'single,Dao động cơ,"Câu này thiếu đáp án đúng để kiểm tra cảnh báo.","Phương án 1","Phương án 2","Phương án 3","Phương án 4",,false,"loi-mau",false,false',
  'true_false,Sóng cơ,"Sóng ngang truyền được trong chất lỏng lý tưởng (chưa hỗ trợ loại câu này).","Đúng","Sai","","",A,true,"loai-chua-ho-tro",false,false',
  'single,Quang học,"Hiện tượng tán sắc ánh sáng chứng minh ánh sáng trắng là:","Hỗn hợp nhiều ánh sáng đơn sắc","Sóng dọc","Dòng electron","Sóng cơ học",A,false,"quang-hoc",false,false',
  'single,Quang học,"Chiết suất của nước đối với ánh sáng đơn sắc nào là lớn nhất?","Đỏ","Vàng","Lục","Tím",D,false,"quang-hoc",false,false',
  'single,Vật lý hạt nhân,"Hạt nhân nguyên tử được cấu tạo bởi:","Proton và neutron","Proton và electron","Neutron và electron","Chỉ có proton",A,false,"hat-nhan",false,false',
  'single,Vật lý hạt nhân,"Dòng bị lỗi số phương án chỉ có 3 mục.",',
].join("\n");

function simpleHash64Hex(input: string): string {
  // Hash ổn định tạm cho adapter (không phải SimHash thật của core).
  const rng = createRng(input);
  const hi = rng.nextUint32().toString(16).padStart(8, "0");
  const lo = rng.nextUint32().toString(16).padStart(8, "0");
  return `${hi}${lo}`;
}

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch ?? "";
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(current);
      current = "";
    } else {
      current += ch ?? "";
    }
  }
  cells.push(current);
  return cells;
}

function toTextBlock(text: string): RichBlock[] {
  return [{ kind: "text", text: text.trim() }];
}

function countMeaningfulTokens(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0).length;
}

/** Adapter tạm cho `importCsv(bytes, name)` theo ADR 0002 §2. */
export function importCsv(bytes: Uint8Array, name: string): ImportResult {
  if (bytes.byteLength > MAX_CSV_BYTES) {
    return {
      questions: [],
      warnings: [
        {
          code: "FILE_TOO_LARGE",
          severity: "error",
          locator: name,
          message: `Tệp vượt giới hạn 10 MB (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB). Đã từ chối toàn bộ tệp.`,
        },
      ],
    };
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  const raw = decoder.decode(bytes).replace(/^\uFEFF/, "");
  const lines = raw.split(/\r?\n/);
  const headerLine = lines[0]?.trim() ?? "";

  if (!headerLine) {
    return {
      questions: [],
      warnings: [
        {
          code: "UNKNOWN_FORMAT",
          severity: "error",
          locator: "row 1",
          message: "Tệp CSV rỗng hoặc thiếu dòng tiêu đề.",
        },
      ],
    };
  }

  const headers = parseCsvRow(headerLine).map((h) => h.trim().toLowerCase());
  const colIndex = (key: string) => headers.indexOf(key);

  const typeIdx = colIndex("type");
  const topicIdx = colIndex("topic");
  const stemIdx = colIndex("stem");
  const correctIdx = colIndex("correct");
  const keepIdx = colIndex("keep_option_order");
  const tagsIdx = colIndex("tags");
  const mediaIdx = colIndex("has_media");
  const oleIdx = colIndex("has_ole_equation");

  if (stemIdx === -1 || correctIdx === -1) {
    return {
      questions: [],
      warnings: [
        {
          code: "UNKNOWN_FORMAT",
          severity: "error",
          locator: "row 1",
          message: "Thiếu cột bắt buộc `stem` hoặc `correct` trong tiêu đề CSV.",
        },
      ],
    };
  }

  const optionCols = ["option_a", "option_b", "option_c", "option_d", "option_e", "option_f"]
    .map((key, idx) => ({ id: String.fromCharCode(65 + idx), idx: colIndex(key) }))
    .filter((entry) => entry.idx !== -1);

  const questions: Question[] = [];
  const warnings: ParseWarning[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rawLine = lines[i] ?? "";
    if (!rawLine.trim()) continue;
    const locator = `row ${i + 1}`;
    const cells = parseCsvRow(rawLine);

    const typeRaw = (typeIdx >= 0 ? cells[typeIdx] : "single")?.trim() || "single";
    if (typeRaw !== "single") {
      warnings.push({
        code: "UNSUPPORTED_TYPE",
        severity: "warning",
        locator,
        message: `Loại câu "${typeRaw}" chưa được MVP hỗ trợ (chỉ nhận "single"). Đã bỏ qua dòng này.`,
      });
      continue;
    }

    const stemText = (cells[stemIdx] ?? "").trim();
    const options = optionCols
      .map((col) => ({
        id: col.id as OptionId,
        text: (cells[col.idx] ?? "").trim(),
      }))
      .filter((opt) => opt.text.length > 0)
      .map((opt) => ({
        id: opt.id,
        content: toTextBlock(opt.text),
      }));

    if (!stemText || options.length < 2) {
      warnings.push({
        code: "BAD_ROW",
        severity: "warning",
        locator,
        message: "Thiếu nội dung câu hỏi hoặc có ít hơn 2 phương án trả lời. Đã bỏ qua dòng này.",
      });
      continue;
    }

    const correctRaw = (cells[correctIdx] ?? "").trim().toUpperCase();
    const validIds = new Set(options.map((opt) => opt.id));
    if (!correctRaw || !validIds.has(correctRaw)) {
      warnings.push({
        code: "MISSING_ANSWER",
        severity: "warning",
        locator,
        message: `Thiếu hoặc sai mã đáp án đúng ("${correctRaw || "trống"}"). Đã bỏ qua dòng này.`,
      });
      continue;
    }

    const topic = (topicIdx >= 0 ? cells[topicIdx] : "")?.trim() || "Chưa phân loại";
    const keepOptionOrder = (keepIdx >= 0 ? cells[keepIdx] : "")?.trim().toLowerCase() === "true";
    const tagsRaw = (tagsIdx >= 0 ? cells[tagsIdx] : "")?.trim() ?? "";
    const tags = tagsRaw
      ? tagsRaw
          .split(";")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const hasMedia = (mediaIdx >= 0 ? cells[mediaIdx] : "")?.trim().toLowerCase() === "true";
    const hasOleEquation = (oleIdx >= 0 ? cells[oleIdx] : "")?.trim().toLowerCase() === "true";
    const lowConfidenceHash = countMeaningfulTokens(stemText) < 5;

    if (hasOleEquation) {
      warnings.push({
        code: "OLE_OBJECT",
        severity: "info",
        locator,
        message: "Câu có đánh dấu đối tượng công thức/OLE; sẽ giữ dạng khối mờ khi nối .docx.",
      });
    }

    const simhash = simpleHash64Hex(`${stemText}|${options.map((o) => o.content[0]?.text ?? "").join("|")}`);
    const id: QuestionId = `q_${simhash.slice(0, 8)}_${i}`;

    questions.push({
      id,
      type: "single",
      stem: toTextBlock(stemText),
      options,
      correct: [correctRaw],
      keep_option_order: keepOptionOrder,
      topic,
      tags,
      source: { file: name, locator },
      simhash,
      low_confidence_hash: lowConfidenceHash,
      has_media: hasMedia,
      has_ole_equation: hasOleEquation,
    });
  }

  return { questions, warnings };
}

/** Stub `importDocx(bytes, name)` — chờ Lin hoàn thiện bước 1.5. */
export function importDocx(bytes: Uint8Array, name: string): ImportResult {
  if (bytes.byteLength > MAX_DOCX_BYTES) {
    return {
      questions: [],
      warnings: [
        {
          code: "FILE_TOO_LARGE",
          severity: "error",
          locator: name,
          message: `Tệp .docx vượt giới hạn 20 MB (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB).`,
        },
      ],
    };
  }
  return {
    questions: [],
    warnings: [
      {
        code: "UNKNOWN_FORMAT",
        severity: "info",
        locator: name,
        message: "Nhập tệp .docx đang được phát triển ở đợt sau (bước 1.5). Hiện vui lòng dùng tệp .csv hoặc dữ liệu mẫu.",
      },
    ],
  };
}

function shuffleInPlace<T>(items: T[], nextInt: (max: number) => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextInt(i + 1);
    const tmp = items[i];
    const swap = items[j];
    if (tmp !== undefined && swap !== undefined) {
      items[i] = swap;
      items[j] = tmp;
    }
  }
  return items;
}

/** Adapter tạm cho `mixExam(bank, config)` theo ADR 0002 §2, dùng `createRng` thật của @vietexam/core. */
export function mixExam(bank: Question[], config: MixConfig): MixResult {
  if (!Number.isInteger(config.variant_count) || config.variant_count < 1) {
    throw new RangeError("Số mã đề phải là số nguyên dương.");
  }

  const byId = new Map<QuestionId, Question>();
  for (const q of bank) byId.set(q.id, q);

  const selectedIds = config.question_ids.filter((id) => byId.has(id));
  if (selectedIds.length === 0) {
    throw new RangeError("Cần chọn ít nhất 1 câu hỏi để trộn đề.");
  }

  const lockedSet = new Set(config.locked_tail.filter((id) => selectedIds.includes(id)));
  const lockedTail = config.locked_tail.filter((id) => lockedSet.has(id));
  const bodyIds = selectedIds.filter((id) => !lockedSet.has(id));

  const rng = createRng(config.seed);
  const variants: ExamVariant[] = [];
  const keyMap: Record<string, OptionId[]> = {};

  for (let v = 0; v < config.variant_count; v++) {
    const variantCode = String(101 + v);
    let orderedBody: QuestionId[];

    if (config.balance_topics) {
      // Nhóm theo chủ đề, trộn câu trong từng chủ đề rồi xen kẽ vòng tròn (round-robin).
      const groups = new Map<string, QuestionId[]>();
      for (const id of bodyIds) {
        const topic = byId.get(id)?.topic ?? "Chưa phân loại";
        const list = groups.get(topic);
        if (list) list.push(id);
        else groups.set(topic, [id]);
      }
      const topicKeys = Array.from(groups.keys()).sort((a, b) => a.localeCompare(b, "vi"));
      const buckets = topicKeys.map((k) => shuffleInPlace([...(groups.get(k) ?? [])], rng.nextInt));
      shuffleInPlace(buckets, rng.nextInt);

      orderedBody = [];
      let added = true;
      let round = 0;
      while (added) {
        added = false;
        for (const bucket of buckets) {
          const item = bucket[round];
          if (item !== undefined) {
            orderedBody.push(item);
            added = true;
          }
        }
        round++;
      }
    } else {
      orderedBody = shuffleInPlace([...bodyIds], rng.nextInt);
    }

    const finalIds = [...orderedBody, ...lockedTail];
    const items = finalIds.map((qid, idx) => {
      const q = byId.get(qid);
      const originalOrder = q ? q.options.map((o) => o.id) : [];
      const optionOrder =
        config.shuffle_options && q && !q.keep_option_order
          ? shuffleInPlace([...originalOrder], rng.nextInt)
          : originalOrder;
      return {
        position: idx + 1,
        question_id: qid,
        option_order: optionOrder,
      };
    });

    variants.push({
      variant_code: variantCode,
      seed: config.seed,
      items,
    });

    keyMap[variantCode] = items.map((item) => {
      const q = byId.get(item.question_id);
      const correctId = q?.correct[0] ?? "";
      return correctId;
    });
  }

  return {
    variants,
    answerKey: {
      exam_id: `exam_${simpleHash64Hex(config.seed).slice(0, 8)}`,
      variants: keyMap,
    },
  };
}

/** Thoát ô CSV để chặn formula injection (`=`, `+`, `-`, `@`, tab, CR). */
export function escapeCsvCell(value: string): string {
  const needsPrefix = /^[=+\-@\t\r]/.test(value);
  const safe = needsPrefix ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/** Adapter tạm cho `exportExam(variant, bank, format)` theo ADR 0002 §2. */
export function exportExam(variant: ExamVariant, bank: Question[], format: "csv" | "docx"): Uint8Array {
  if (format === "docx") {
    throw new Error("Xuất tệp .docx đang được phát triển ở đợt sau (bước 1.5).");
  }

  const byId = new Map<QuestionId, Question>();
  for (const q of bank) byId.set(q.id, q);

  const lines = ["variant_code,position,question_id,topic,stem,A,B,C,D,correct_label"];
  for (const item of variant.items) {
    const q = byId.get(item.question_id);
    if (!q) continue;
    const stemText = q.stem.map((b) => b.text).join(" ");
    const optionMap = new Map(q.options.map((o) => [o.id, o.content.map((b) => b.text).join(" ")]));
    const renderedOptions = item.option_order.map((optId) => optionMap.get(optId) ?? "");
    const correctOrigId = q.correct[0] ?? "";
    const correctPosIdx = item.option_order.indexOf(correctOrigId);
    const correctLabel = correctPosIdx >= 0 ? String.fromCharCode(65 + correctPosIdx) : "";

    const row = [
      variant.variant_code,
      String(item.position),
      q.id,
      q.topic,
      stemText,
      renderedOptions[0] ?? "",
      renderedOptions[1] ?? "",
      renderedOptions[2] ?? "",
      renderedOptions[3] ?? "",
      correctLabel,
    ].map(escapeCsvCell);

    lines.push(row.join(","));
  }

  return new TextEncoder().encode(lines.join("\r\n"));
}

/** Placeholder chờ Lin hoàn thiện bước 1.2. */
export function findDuplicates(_questions: Question[], _opts?: { maxHamming?: number }): DuplicatePair[] {
  void _questions;
  void _opts;
  return [];
}

/** Placeholder chờ Lin hoàn thiện bước 1.3. */
export function search(_query: string, _topic?: string): SearchHit[] {
  void _query;
  void _topic;
  return [];
}
