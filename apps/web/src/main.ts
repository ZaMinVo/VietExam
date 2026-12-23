import { StrictMode, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { StudentApp } from "./student/StudentApp";
import { isStudentLocation } from "./student/relayClient";
import { TeacherApp } from "./teacher/TeacherApp";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Không tìm thấy phần tử #root trong index.html.");
}

const isStudent = isStudentLocation(window.location.pathname, window.location.search);
createRoot(rootEl).render(h(StrictMode, null, h(isStudent ? StudentApp : TeacherApp, null)));

function showUpdateBanner(waiting: ServiceWorker, onReload: () => void): void {
  const existing = document.querySelector("[data-testid='sw-update-banner']");
  if (existing) return;

  const banner = document.createElement("div");
  banner.className = "sw-update-banner";
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.setAttribute("data-testid", "sw-update-banner");

  const text = document.createElement("span");
  text.textContent = "Đã có bản cập nhật mới.";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-primary btn-sm";
  button.textContent = "Tải lại";
  button.addEventListener("click", () => {
    button.disabled = true;
    onReload();
    waiting.postMessage({ type: "SKIP_WAITING" });
  });

  banner.append(text, button);
  document.body.append(banner);
}

// Đăng ký service worker để ứng dụng hoạt động offline sau lần tải đầu.
if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  window.addEventListener("load", () => {
    let reloadOnChange = false;
    let refreshing = false;

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!reloadOnChange || refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    const promptIfWaiting = (worker: ServiceWorker | null) => {
      if (worker && navigator.serviceWorker.controller) {
        showUpdateBanner(worker, () => {
          reloadOnChange = true;
        });
      }
    };

    void navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        promptIfWaiting(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed") {
              promptIfWaiting(installing);
            }
          });
        });
      })
      .catch(() => {
        // Bỏ qua lỗi đăng ký SW ở môi trường không hỗ trợ (ví dụ dev mode cũ).
      });
  });
}
