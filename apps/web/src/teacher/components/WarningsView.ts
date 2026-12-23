import { createElement as h, useMemo, useState } from "react";
import type { ParseWarning } from "@vietexam/core/schema";
import type { StoredWarning } from "../storage";

export interface WarningsViewProps {
  warnings: StoredWarning[];
  onGoToImport: () => void;
}

type SeverityFilter = "all" | ParseWarning["severity"];

function severityLabel(severity: ParseWarning["severity"]): string {
  switch (severity) {
    case "error":
      return "Nghiêm trọng";
    case "warning":
      return "Cảnh báo";
    case "info":
      return "Thông tin";
  }
}

export function WarningsView(props: WarningsViewProps) {
  const [filter, setFilter] = useState<SeverityFilter>("all");

  const counts = useMemo(() => {
    let error = 0;
    let warning = 0;
    let info = 0;
    for (const w of props.warnings) {
      if (w.severity === "error") error++;
      else if (w.severity === "warning") warning++;
      else info++;
    }
    return { all: props.warnings.length, error, warning, info };
  }, [props.warnings]);

  const filtered = useMemo(
    () => (filter === "all" ? props.warnings : props.warnings.filter((w) => w.severity === filter)),
    [props.warnings, filter],
  );

  return h(
    "section",
    { "aria-labelledby": "warnings-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "warnings-heading", className: "page-title" }, "Danh sách cảnh báo"),
        h(
          "p",
          { className: "page-desc" },
          "Mọi cảnh báo từ quá trình nhập tệp theo chuẩn ParseWarning (severity, code, locator, message). Mức nghiêm trọng (error) sẽ từ chối toàn bộ tệp.",
        ),
      ),
    ),

    h(
      "div",
      { className: "card" },
      props.warnings.length === 0
        ? h(
            "div",
            { className: "empty-state" },
            h("p", { className: "empty-state-title" }, "Chưa có cảnh báo nào"),
            h(
              "p",
              { className: "empty-state-desc" },
              "Nhập tệp CSV hoặc dữ liệu mẫu để kiểm tra các dòng lỗi, thiếu đáp án hoặc đối tượng cần lưu ý.",
            ),
            h(
              "button",
              { type: "button", className: "btn btn-primary", onClick: props.onGoToImport },
              "Đi tới Nhập tệp",
            ),
          )
        : h(
            "div",
            null,
            h(
              "div",
              { className: "filter-bar" },
              h(
                "div",
                { className: "filter-pills", role: "group", "aria-label": "Lọc theo mức độ" },
                (["all", "error", "warning", "info"] as SeverityFilter[]).map((key) =>
                  h(
                    "button",
                    {
                      key,
                      type: "button",
                      className: "filter-pill",
                      "aria-pressed": filter === key,
                      onClick: () => setFilter(key),
                    },
                    key === "all"
                      ? `Tất cả (${counts.all})`
                      : `${severityLabel(key)} (${counts[key]})`,
                  ),
                ),
              ),
            ),
            filtered.length === 0
              ? h(
                  "p",
                  { className: "page-desc", style: { padding: "12px 0" } },
                  "Không có cảnh báo nào ở mức độ đã chọn.",
                )
              : h(
                  "div",
                  { className: "table-wrap" },
                  h(
                    "table",
                    { className: "data-table" },
                    h(
                      "thead",
                      null,
                      h(
                        "tr",
                        null,
                        h("th", null, "Mức độ"),
                        h("th", null, "Mã"),
                        h("th", null, "Vị trí (locator)"),
                        h("th", null, "Nội dung"),
                      ),
                    ),
                    h(
                      "tbody",
                      null,
                      filtered.map((item) =>
                        h(
                          "tr",
                          { key: item.id, "data-severity": item.severity },
                          h(
                            "td",
                            null,
                            h(
                              "span",
                              { className: `badge badge-${item.severity}` },
                              `${severityLabel(item.severity)} (${item.severity})`,
                            ),
                          ),
                          h("td", { className: "mono" }, item.code),
                          h("td", { className: "mono" }, item.locator),
                          h("td", null, item.message),
                        ),
                      ),
                    ),
                  ),
                ),
          ),
    ),
  );
}
