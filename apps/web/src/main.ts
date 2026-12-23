import { StrictMode, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { TeacherApp } from "./teacher/TeacherApp";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Không tìm thấy phần tử #root trong index.html.");
}

createRoot(rootEl).render(h(StrictMode, null, h(TeacherApp, null)));

// Đăng ký service worker để ứng dụng hoạt động offline sau lần tải đầu.
if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // Bỏ qua lỗi đăng ký SW ở môi trường không hỗ trợ (ví dụ dev mode cũ).
    });
  });
}
