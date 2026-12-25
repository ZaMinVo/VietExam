import { expect, test } from "@playwright/test";
import type { AttemptSnapshot } from "@vietexam/core/schema";
import { createExamCrypto, generateKey } from "../src/student/crypto";
import type { StudentExamPayload, StudentRevealPayload } from "../src/student/types";

test("quiz hiển thị nhãn phương án A, B, C, D theo vị trí, gửi opt.id gốc và xem lại đúng nhãn vị trí", async ({
  page,
}) => {
  const sessionId = "sess-pos-labels-1";
  const key = generateKey();
  const cryptoImpl = await createExamCrypto(key);

  // Mô phỏng đề trộn có thứ tự option_order = [B, D, A, C] khác A–D gốc.
  const examPayload: StudentExamPayload = {
    title: "Kiểm tra nhãn vị trí phương án",
    variant_code: "101",
    questions: [
      {
        id: "q-shuffled-1",
        position: 1,
        stem: [{ kind: "text", text: "Câu 1 đã trộn thứ tự phương án?" }],
        options: [
          { id: "B", content: [{ kind: "text", text: "Phương án đúng ở vị trí đầu" }] },
          { id: "D", content: [{ kind: "text", text: "Phương án ở vị trí thứ hai" }] },
          { id: "A", content: [{ kind: "text", text: "Phương án ở vị trí thứ ba" }] },
          { id: "C", content: [{ kind: "text", text: "Phương án ở vị trí thứ tư" }] },
        ],
      },
    ],
  };

  // Đáp án đúng là opt.id gốc "B" (đang nằm ở vị trí đầu, tức nhãn hiển thị "A").
  const revealPayload: StudentRevealPayload = {
    answers: {
      "q-shuffled-1": { correct: ["B"] },
    },
  };

  const examCiphertext = await cryptoImpl.encrypt(examPayload, { field: "exam" });
  let revealCiphertext: string | null = null;
  let lastSubmitted: { seq: number; submitted: boolean; attemptId: string; ciphertext: string } | null = null;

  await page.route("**/v1/sessions/**", async (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() === "GET" && url.endsWith(`/v1/sessions/${sessionId}`)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "open",
          exam_ciphertext: examCiphertext,
          reveal_ciphertext: revealCiphertext,
        }),
      });
      return;
    }

    const putMatch = url.match(/\/v1\/sessions\/[^/]+\/attempts\/([^/?#]+)$/);
    if (req.method() === "PUT" && putMatch?.[1]) {
      const attemptId = decodeURIComponent(putMatch[1]);
      const body = JSON.parse(req.postData() ?? "{}") as {
        seq: number;
        submitted: boolean;
        ciphertext: string;
      };
      if (!lastSubmitted || body.seq > lastSubmitted.seq) {
        lastSubmitted = { ...body, attemptId };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ stored_seq: body.seq }),
      });
      return;
    }

    await route.abort();
  });

  await page.goto(`/s/${sessionId}#k=${key}`);
  await expect(page.getByRole("heading", { name: "Vào làm bài" })).toBeVisible();
  await page.getByLabel("Mã học sinh").fill("HS-POS-01");
  await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();

  const optionKeys = page.locator('[data-testid="active-question"] .student-option-key');
  await expect(optionKeys).toHaveText(["A", "B", "C", "D"]);

  // Chọn phương án nhãn hiển thị "A" (tức opt.id gốc "B").
  await page.getByRole("radio").nth(0).click();
  await page.getByRole("button", { name: "Nộp bài" }).first().click();

  await expect(page.getByTestId("submitted-view")).toBeVisible();
  await expect(page.getByText(/Thầy cô đã nhận bài của em/)).toBeVisible({ timeout: 10_000 });
  expect(lastSubmitted).not.toBeNull();
  const submitted = lastSubmitted!;
  const decrypted = (await cryptoImpl.decrypt(submitted.ciphertext, {
    field: "attempt",
    sessionId,
    attemptId: submitted.attemptId,
    seq: submitted.seq,
  })) as AttemptSnapshot;
  expect(decrypted.events[0]?.selected).toBe("B");

  // Công bố đáp án: phải hiện nhãn vị trí A, không phải mã gốc B.
  revealCiphertext = await cryptoImpl.encrypt(revealPayload, { field: "reveal", sessionId });
  await page.getByRole("button", { name: "Kiểm tra đáp án" }).click();
  const revealSection = page.getByTestId("reveal-section");
  await expect(revealSection).toBeVisible();
  await expect(revealSection).toContainText("Đúng");
  await expect(revealSection).toContainText("Bạn chọn: A · Đáp án đúng: A");
});
