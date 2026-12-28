import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";
import type { AttemptSnapshot } from "../../../packages/core/src/schema";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

test.describe("Dashboard giáo viên 4 mục", () => {
  test("desktop hiện đúng 4 mục theo thứ tự, tab con chỉ hiện của mục đang mở và trạng thái cập nhật", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const mainNav = page.getByRole("navigation", { name: "Mục chính" });
    await expect(mainNav).toBeVisible();

    const sectionButtons = mainNav.locator("button.ve-step-btn");
    await expect(sectionButtons).toHaveCount(4);

    // Đúng thứ tự 4 mục: Kho đề, Tạo đề, Thi online, Thi giấy
    await expect(sectionButtons.nth(0)).toHaveAccessibleName(/^Kho đề:/);
    await expect(sectionButtons.nth(1)).toHaveAccessibleName(/^Tạo đề:/);
    await expect(sectionButtons.nth(2)).toHaveAccessibleName(/^Thi online:/);
    await expect(sectionButtons.nth(3)).toHaveAccessibleName(/^Thi giấy:/);

    // Đang ở Kho đề: aria-current="page"
    await expect(sectionButtons.nth(0)).toHaveAttribute("aria-current", "page");
    await expect(sectionButtons.nth(1)).not.toHaveAttribute("aria-current");
    await expect(sectionButtons.nth(2)).not.toHaveAttribute("aria-current");
    await expect(sectionButtons.nth(3)).not.toHaveAttribute("aria-current");

    // Tab con chỉ hiện các tab của Kho đề
    const bankSubNav = page.getByRole("navigation", { name: "Mục con của Kho đề" });
    await expect(bankSubNav).toBeVisible();
    await expect(bankSubNav.getByRole("button")).toHaveText([
      "Kho câu hỏi",
      "Tải đề lên",
      /^Cần xem lại/,
      "Câu bị trùng",
    ]);

    // Nạp đề mẫu → kiểm tra trạng thái mục Kho đề hiện số câu
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(sectionButtons.nth(0)).toHaveAccessibleName(/10 câu/);

    // Chuyển sang Tạo đề → trộn đề → trạng thái hiện số mã đề
    await sectionButtons.nth(1).click();
    await expect(sectionButtons.nth(1)).toHaveAttribute("aria-current", "page");
    const mixSubNav = page.getByRole("navigation", { name: "Mục con của Tạo đề" });
    await expect(mixSubNav.getByRole("button")).toHaveText(["Trộn đề"]);
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(sectionButtons.nth(1)).toHaveAccessibleName(/2 mã đề/);

    // Kiểm tra bàn phím: Tab và Enter chuyển sang Kho đề được
    await sectionButtons.nth(0).focus();
    await page.keyboard.press("Enter");
    await expect(sectionButtons.nth(0)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Kho câu hỏi" })).toBeVisible();
  });

  test("từ Thi online mở báo cáo mặc định nguồn live; từ Thi giấy mặc định nguồn giấy; đổi nguồn trong báo cáo vẫn được", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const mainNav = page.getByRole("navigation", { name: "Mục chính" });

    // Mở Thi online → Báo cáo phiên online
    await mainNav.getByRole("button", { name: /^Thi online:/ }).click();
    const onlineSubNav = page.getByRole("navigation", { name: "Mục con của Thi online" });
    await expect(onlineSubNav.getByRole("button")).toHaveText(["Mở phiên (QR)", "Báo cáo phiên online"]);

    await onlineSubNav.getByRole("button", { name: "Báo cáo phiên online" }).click();
    await expect(mainNav.getByRole("button", { name: /^Thi online:/ })).toHaveAttribute("aria-current", "page");
    await expect(onlineSubNav.getByRole("button", { name: "Báo cáo phiên online" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Dù chưa có phiên live nào, mở từ Thi online vẫn giữ nguồn live
    await expect(page.getByRole("button", { name: /^Phiên trực tiếp/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Nhập CSV bài giấy" })).toHaveAttribute("aria-pressed", "false");

    // Mở Thi giấy → Báo cáo bài giấy
    await mainNav.getByRole("button", { name: /^Thi giấy:/ }).click();
    const paperSubNav = page.getByRole("navigation", { name: "Mục con của Thi giấy" });
    await expect(paperSubNav.getByRole("button")).toHaveText(["In & chấm phiếu", "Báo cáo bài giấy"]);

    await paperSubNav.getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(mainNav.getByRole("button", { name: /^Thi giấy:/ })).toHaveAttribute("aria-current", "page");
    await expect(paperSubNav.getByRole("button", { name: "Báo cáo bài giấy" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("button", { name: "Nhập CSV bài giấy" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /^Phiên trực tiếp/ })).toHaveAttribute("aria-pressed", "false");

    // Vẫn đổi nguồn được ngay trong báo cáo
    await page.getByRole("button", { name: /^Phiên trực tiếp/ }).click();
    await expect(page.getByRole("button", { name: /^Phiên trực tiếp/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("đổi nguồn ngay trong báo cáo luôn cập nhật mục chính và mục con cả hai chiều", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const mainNav = page.getByRole("navigation", { name: "Mục chính" });

    // Chiều 1: Thi online → Báo cáo phiên online → bấm "Nhập CSV bài giấy" trong báo cáo
    await mainNav.getByRole("button", { name: /^Thi online:/ }).click();
    await page
      .getByRole("navigation", { name: "Mục con của Thi online" })
      .getByRole("button", { name: "Báo cáo phiên online" })
      .click();
    await expect(mainNav.getByRole("button", { name: /^Thi online:/ })).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: "Nhập CSV bài giấy" }).click();
    await expect(page.getByRole("button", { name: "Nhập CSV bài giấy" })).toHaveAttribute("aria-pressed", "true");
    await expect(mainNav.getByRole("button", { name: /^Thi giấy:/ })).toHaveAttribute("aria-current", "page");
    await expect(mainNav.getByRole("button", { name: /^Thi online:/ })).not.toHaveAttribute("aria-current");
    await expect(
      page
        .getByRole("navigation", { name: "Mục con của Thi giấy" })
        .getByRole("button", { name: "Báo cáo bài giấy" }),
    ).toHaveAttribute("aria-current", "page");

    // Chiều 2: từ Báo cáo bài giấy → bấm "Phiên trực tiếp" trong báo cáo
    await page.getByRole("button", { name: /^Phiên trực tiếp/ }).click();
    await expect(page.getByRole("button", { name: /^Phiên trực tiếp/ })).toHaveAttribute("aria-pressed", "true");
    await expect(mainNav.getByRole("button", { name: /^Thi online:/ })).toHaveAttribute("aria-current", "page");
    await expect(mainNav.getByRole("button", { name: /^Thi giấy:/ })).not.toHaveAttribute("aria-current");
    await expect(
      page
        .getByRole("navigation", { name: "Mục con của Thi online" })
        .getByRole("button", { name: "Báo cáo phiên online" }),
    ).toHaveAttribute("aria-current", "page");
  });

  test("chưa có phiên online: sau khi nhập CSV bài giấy, mở báo cáo online luôn trống cả qua tab và nút", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    // Nạp đề mẫu và nhập CSV bài giấy gồm 3 học sinh (hồ sơ chưa có phiên online nào).
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập \d+ câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

    const mainNav = page.getByRole("navigation", { name: "Mục chính" });
    await mainNav.getByRole("button", { name: /^Thi giấy:/ }).click();
    await page
      .getByRole("navigation", { name: "Mục con của Thi giấy" })
      .getByRole("button", { name: "Báo cáo bài giấy" })
      .click();

    const noteText = await page.locator(".filter-note").first().innerText();
    const totalQuestions = Number(noteText.match(/(\d+)\s+câu/)?.[1] ?? 10);
    const cols = Array.from({ length: totalQuestions }, (_, i) => String(i + 1));
    const answers = Array.from({ length: totalQuestions }, () => "A").join(",");
    const csvContent = [
      ["student_code", "variant_code", ...cols].join(","),
      `HS-01,101,${answers}`,
      `HS-02,101,${answers}`,
      `HS-03,101,${answers}`,
    ].join("\n");

    await page.locator("#paper-csv-input").setInputFiles({
      name: "bai-giay-3hs.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csvContent, "utf8"),
    });
    await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(3);

    // Đường 1: chuyển qua tab Thi online → Báo cáo phiên online
    await mainNav.getByRole("button", { name: /^Thi online:/ }).click();
    await page
      .getByRole("navigation", { name: "Mục con của Thi online" })
      .getByRole("button", { name: "Báo cáo phiên online" })
      .click();
    await expect(page.getByRole("button", { name: "Phiên trực tiếp (0)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Chưa có phiên trực tiếp nào/)).toBeVisible();
    await expect(page.getByTestId("report-empty")).toBeVisible();
    await expect(page.getByTestId("report-output")).toHaveCount(0);

    // Quay lại Thi giấy → Báo cáo bài giấy vẫn giữ 3 học sinh giấy
    await mainNav.getByRole("button", { name: /^Thi giấy:/ }).click();
    await page
      .getByRole("navigation", { name: "Mục con của Thi giấy" })
      .getByRole("button", { name: "Báo cáo bài giấy" })
      .click();
    await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(3);

    // Đường 2: bấm nút "Phiên trực tiếp (0)" ngay trong báo cáo
    await page.getByRole("button", { name: "Phiên trực tiếp (0)" }).click();
    await expect(page.getByRole("button", { name: "Phiên trực tiếp (0)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Chưa có phiên trực tiếp nào/)).toBeVisible();
    await expect(page.getByTestId("report-empty")).toBeVisible();
    await expect(page.getByTestId("report-output")).toHaveCount(0);
  });

  test("bấm lại nút nguồn đang chọn (live và paper) không làm mất báo cáo", async ({ page }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/");

      // 1. Nạp đề mẫu và tạo phiên trực tiếp có 3 học sinh nộp bài.
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập \d+ câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      const mainNav = page.getByRole("navigation", { name: "Mục chính" });
      await mainNav.getByRole("button", { name: /^Thi online:/ }).click();
      await page.getByLabel("Tên bài kiểm tra").fill("Kiểm tra bấm lại nguồn");
      await page.getByLabel("Địa chỉ máy chủ thi").fill(relayBase);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();

      const joinLinkEl = page.getByTestId("live-join-link");
      await expect(joinLinkEl).toBeVisible();
      const joinLink = (await joinLinkEl.textContent()) ?? "";
      const sessionKey = await importKey(keyFromJoinUrl(joinLink) ?? "");
      const sessionId = /\/s\/([A-Za-z0-9_-]{22})#k=/.exec(joinLink)?.[1] ?? "";

      await Promise.all(
        ["HS-01", "HS-02", "HS-03"].map(async (code) => {
          const attemptId = randomUUID();
          const snapshot: AttemptSnapshot = {
            attempt_id: attemptId,
            seq: 1,
            submitted: true,
            events: [
              {
                attempt_id: attemptId,
                session_id: sessionId,
                student_code: code,
                variant_code: "101",
                question_id: "q-1",
                position: 1,
                selected: "A",
                time_spent_ms: 1200,
                answered_at: new Date().toISOString(),
              },
            ],
          };
          const ct = await encryptBody(sessionKey, snapshot, {
            field: "attempt",
            sessionId,
            attemptId,
            seq: 1,
          });
          const res = await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${attemptId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ seq: 1, submitted: true, ciphertext: ct }),
          });
          expect(res.status).toBe(200);
        }),
      );

      await expect(page.getByTestId("live-submitted-count")).toHaveText("3", { timeout: 10_000 });
      await page.getByRole("button", { name: "Nhận bài" }).click();
      await expect(page.getByTestId("live-pulled-count")).toHaveText("3", { timeout: 10_000 });

      // 2. Mở Báo cáo phiên online → bấm lại nút "Phiên trực tiếp (1)" đang chọn → không mất báo cáo.
      const onlineSubNav = page.getByRole("navigation", { name: "Mục con của Thi online" });
      await onlineSubNav.getByRole("button", { name: "Báo cáo phiên online" }).click();
      await expect(page.getByTestId("report-output")).toBeVisible();
      await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(3);
      const liveItemCount = await page.getByTestId("report-items-table").locator("tbody tr").count();
      expect(liveItemCount).toBeGreaterThan(0);

      const liveBtn = page.getByRole("button", { name: "Phiên trực tiếp (1)" });
      await expect(liveBtn).toHaveAttribute("aria-pressed", "true");
      await liveBtn.click();

      await expect(page.getByTestId("report-output")).toBeVisible();
      await expect(page.getByTestId("report-empty")).toHaveCount(0);
      await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(3);
      await expect(page.getByTestId("report-items-table").locator("tbody tr")).toHaveCount(liveItemCount);

      // Bấm lại tab "Báo cáo phiên online" đang mở cũng không làm mất báo cáo.
      await onlineSubNav.getByRole("button", { name: "Báo cáo phiên online" }).click();
      await expect(page.getByTestId("report-output")).toBeVisible();
      await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(3);

      // 3. Mở Báo cáo bài giấy → nhập CSV 2 HS → bấm lại nút "Nhập CSV bài giấy" đang chọn → không mất báo cáo.
      await mainNav.getByRole("button", { name: /^Thi giấy:/ }).click();
      const paperSubNav = page.getByRole("navigation", { name: "Mục con của Thi giấy" });
      await paperSubNav.getByRole("button", { name: "Báo cáo bài giấy" }).click();

      const noteText = await page.locator(".filter-note").first().innerText();
      const totalQuestions = Number(noteText.match(/(\d+)\s+câu/)?.[1] ?? 10);
      const cols = Array.from({ length: totalQuestions }, (_, i) => String(i + 1));
      const answers = Array.from({ length: totalQuestions }, () => "A").join(",");
      const csvContent = [
        ["student_code", "variant_code", ...cols].join(","),
        `HS-G1,101,${answers}`,
        `HS-G2,101,${answers}`,
      ].join("\n");

      await page.locator("#paper-csv-input").setInputFiles({
        name: "bai-giay-2hs.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csvContent, "utf8"),
      });
      await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(2);

      const paperBtn = page.getByRole("button", { name: "Nhập CSV bài giấy" });
      await expect(paperBtn).toHaveAttribute("aria-pressed", "true");
      await paperBtn.click();

      await expect(page.getByTestId("report-output")).toBeVisible();
      await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(2);

      // Bấm lại tab "Báo cáo bài giấy" đang mở cũng không làm mất báo cáo.
      await paperSubNav.getByRole("button", { name: "Báo cáo bài giấy" }).click();
      await expect(page.getByTestId("report-output")).toBeVisible();
      await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(2);
    } finally {
      await relay.close();
    }
  });

  test("màn 360px hiện đúng 4 mục, không tràn ngang, menu kéo nhóm đủ 4 mục", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/");

    const mainNav = page.getByRole("navigation", { name: "Mục chính" });
    await expect(mainNav).toBeVisible();
    const sectionButtons = mainNav.locator("button.ve-step-btn");
    await expect(sectionButtons).toHaveCount(4);
    await expect(sectionButtons.nth(0)).toHaveAccessibleName(/^Kho đề:/);
    await expect(sectionButtons.nth(1)).toHaveAccessibleName(/^Tạo đề:/);
    await expect(sectionButtons.nth(2)).toHaveAccessibleName(/^Thi online:/);
    await expect(sectionButtons.nth(3)).toHaveAccessibleName(/^Thi giấy:/);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Menu kéo trên điện thoại có đủ 4 nhóm mục
    await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByText("Kho đề", { exact: true })).toBeVisible();
    await expect(drawer.getByText("Tạo đề", { exact: true })).toBeVisible();
    await expect(drawer.getByText("Thi online", { exact: true })).toBeVisible();
    await expect(drawer.getByText("Thi giấy", { exact: true })).toBeVisible();

    await drawer.getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(page.getByRole("button", { name: "Nhập CSV bài giấy" })).toHaveAttribute("aria-pressed", "true");
  });
});
