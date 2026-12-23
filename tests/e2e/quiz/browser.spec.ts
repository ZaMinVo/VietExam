// Bước 2.5: web học sinh thật (bản build) + relay thật.
import { decryptBody, encryptBody, generateKey, importKey } from "@vietexam/core/crypto";
import type { AttemptSnapshot } from "@vietexam/core/schema";
import { expect, test } from "@playwright/test";

declare const fetch: (url: string, init?: object) => Promise<{ json: () => Promise<unknown> }>;
declare const console: { log: (line: string) => void };
import { createSession, liveCounts, startRelayProcess, teacherHeaders, type Pulled } from "./relay.ts";

const QUESTIONS = 10;
const exam = {
  title: "Đề mạng chập chờn",
  variant_code: "101",
  questions: Array.from({ length: QUESTIONS }, (_, i) => ({
    id: `q${i + 1}`,
    position: i + 1,
    stem: [{ kind: "text", text: `Câu hỏi số ${i + 1}` }],
    options: ["A", "B", "C", "D"].map((id) => ({ id, content: [{ kind: "text", text: `Phương án ${id}` }] })),
  })),
};

let relay: Awaited<ReturnType<typeof startRelayProcess>>;
test.beforeEach(async ({ baseURL }) => {
  relay = await startRelayProcess({ ALLOWED_ORIGINS: baseURL!, PUBLIC_WEB_URL: baseURL! });
});
test.afterEach(async () => {
  await relay.stop();
});

// PR #34 bỏ qua ?relay= để tránh gửi bài sang máy lạ; web học sinh gọi /v1 cùng origin.
const studentPath = (sessionId: string, key: string) => `/s/${sessionId}#k=${key}`;
const relayTarget = (baseURL: string, reqUrl: string) => `${relay.url}${reqUrl.slice(baseURL.replace(/\/$/, "").length)}`;

test("đề mã hóa bằng lõi mở được trên web học sinh thật và xóa #k= khỏi URL", async ({ page, baseURL }) => {
  const key = generateKey();
  const session = await createSession(relay.url, await encryptBody(await importKey(key), exam, { field: "exam" }));
  await page.route(`${baseURL}/v1/**`, async (route) => {
    const response = await route.fetch({ url: relayTarget(baseURL!, route.request().url()) });
    await route.fulfill({ response });
  });
  await page.goto(studentPath(session.session_id, key));
  await expect(page.getByRole("heading", { name: "Vào làm bài" })).toBeVisible();
  expect(page.url()).not.toContain("#k=");
  expect(page.url()).not.toContain(key);
});

test("mất 20% số lần gửi và rớt mạng giữa bài: giáo viên nhận đúng 1 bài, đủ đáp án", async ({ page, context, baseURL }) => {
  const key = generateKey();
  const keyObj = await importKey(key);
  const session = await createSession(relay.url, await encryptBody(keyObj, exam, { field: "exam" }));

  // Cứ 5 lần gửi mất 1 lần, xen kẽ: request không tới relay / relay đã lưu nhưng phản hồi mất.
  let offline = false;
  let puts = 0;
  const lost = { request: 0, response: 0 };
  await page.route(`${baseURL}/v1/**`, async (route) => {
    if (offline) return route.abort("internetdisconnected");
    const target = relayTarget(baseURL!, route.request().url());
    if (route.request().method() !== "PUT" || ++puts % 5 !== 2) {
      const response = await route.fetch({ url: target });
      return route.fulfill({ response });
    }
    if (lost.request <= lost.response) {
      lost.request++;
      return route.abort("connectionreset");
    }
    lost.response++;
    await (await route.fetch({ url: target })).dispose();
    return route.abort("connectionreset");
  });

  await page.goto(studentPath(session.session_id, key));
  await page.getByLabel("Mã học sinh").fill("HS-CHAP-CHON");
  await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();

  const chosen: string[] = [];
  for (let i = 0; i < QUESTIONS; i++) {
    if (i === 4) {
      offline = true;
      await context.setOffline(true);
    }
    if (i === 7) {
      offline = false;
      await context.setOffline(false);
    }
    await expect(page.getByRole("heading", { name: `Câu ${i + 1}`, exact: true })).toBeVisible();
    const option = "ABCD"[(i * 3) % 4]!;
    chosen.push(option);
    await page.getByRole("radio", { name: `Phương án ${option}` }).click();
    await expect(page.getByRole("radio", { name: `Phương án ${option}` })).toBeChecked();
    if (i < QUESTIONS - 1) await page.getByRole("button", { name: "Câu tiếp" }).click();
  }
  await page.getByRole("button", { name: "Nộp bài" }).last().click();
  await expect(page.getByTestId("submitted-view")).toBeVisible();
  await expect(page.getByText("Thầy cô đã nhận bài của em.", { exact: true })).toBeVisible({ timeout: 60_000 });

  expect(lost.request).toBeGreaterThan(0);
  expect(lost.response).toBeGreaterThan(0);
  const res = await fetch(`${relay.url}/v1/sessions/${session.session_id}/attempts`, { headers: teacherHeaders(session) });
  const { items } = (await res.json()) as { items: Pulled[] };
  expect(items).toHaveLength(1);
  expect(items[0]!.submitted).toBe(true);
  const snapshot = (await decryptBody(keyObj, items[0]!.ciphertext, {
    field: "attempt",
    sessionId: session.session_id,
    attemptId: items[0]!.attempt_id,
    seq: items[0]!.seq,
  })) as AttemptSnapshot;
  expect(snapshot.events.map((e) => e.selected)).toEqual(chosen);
  expect(await liveCounts(relay.url, session)).toEqual({ joined: 1, submitted: 1 });
  console.log(`QUIZ_BROWSER ${JSON.stringify({ puts, ...lost, seq: items[0]!.seq })}`);
});
