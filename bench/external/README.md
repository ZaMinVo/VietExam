# Benchmark trên mẫu phiếu ngoài

Bộ ảnh: <https://github.com/phamdoantinh/paperbasedmcqscoring> (MIT). Cần macOS (`sips`).
Không chép ảnh hay đáp án của bộ đó vào repo này: phiếu có tên và mã sinh viên.

```bash
git clone https://github.com/phamdoantinh/paperbasedmcqscoring /tmp/paper-mcq
PAPER_MCQ_DIR=/tmp/paper-mcq/images/demo2 npm run bench:external   # ảnh quét
PAPER_MCQ_DIR=/tmp/paper-mcq/images/demo1 npm run bench:external   # ảnh chụp
# thêm PAPER_MCQ_VERBOSE=1 để xem từng chỗ lệch (in ra mã sinh viên, đừng dán vào PR)
```

`agree` là số trường trùng với đầu ra của hệ thống bên đó (không phải nhãn người ghi, có ít nhất một chỗ
nghi sai). `asked` là số trường bộ chuyển muốn giáo viên xem lại, `silent` là số trường lệch mà không hỏi.

Đây là số đo của **bộ chuyển** (`paper-mcq.ts`), không phải của `readSheet`: mẫu phiếu đó khác phiếu VietExam.

Đã biết: 4/9 ảnh chụp không tìm được ô định vị; ảnh chụp giấy cong và chì loá còn đọc sót. Ngưỡng và cách
căn ô được chỉnh trên chính 14 ảnh này, nên đừng coi là độ chính xác trên ảnh mới.
