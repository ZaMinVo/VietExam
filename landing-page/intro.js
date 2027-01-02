/* global document, window, matchMedia, setTimeout, clearTimeout, IntersectionObserver, scrollY, addEventListener */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* Intro: logo tự dựng, lướt qua bốn tính năng, rồi logo bay về góc trên. Chạy mỗi lần tải trang. */
const intro = $(".intro");
const markEl = $(".intro-mark");
const scenes = $$(".intro .scene");
const dots = $$(".intro-progress i");
let timers = [], flight;

const stopTimers = () => timers.forEach(clearTimeout);
function closeIntro() {
  stopTimers();
  flight?.cancel();
  if (intro.open) intro.close();
}
function show(i) {
  scenes.forEach((s, n) => s.classList.toggle("on", n === i));
  if (i) dots[i - 1].classList.add("on");
}
function leave() {
  const from = markEl.getBoundingClientRect();
  const logo = $(".top .logo").getBoundingClientRect(); // ô biểu tượng là phần vuông bên trái logo
  intro.classList.add("leaving");
  flight = markEl.animate(
    [{ transform: "none" }, { transform: `translate(${logo.left - from.left}px, ${logo.top - from.top}px) scale(${logo.height / from.width})` }],
    { duration: 500, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" },
  );
  flight.onfinish = closeIntro;
}
$(".intro-skip").addEventListener("click", closeIntro);
intro.addEventListener("cancel", stopTimers);

if (!calm && intro.showModal) {
  intro.showModal();
  const LOGO = 2200, SCENE = 1700;
  timers = [1, 2, 3, 4].map((i) => setTimeout(show, LOGO + (i - 1) * SCENE, i));
  timers.push(setTimeout(show, LOGO + 4 * SCENE, 0), setTimeout(leave, LOGO + 4 * SCENE + 600));
}

/* Hiện dần khi cuộn tới */
if ("IntersectionObserver" in window) {
  document.documentElement.classList.add("js");
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }), { threshold: 0.2 });
  $$(".reveal").forEach((el) => io.observe(el));
}

/* Ảnh giao diện đang nghiêng, thẳng dần khi cuộn; lưới nền sáng theo con trỏ */
if (!calm) {
  const win = $(".window"), hero = $(".hero");
  const tilt = () => win.style.setProperty("--tilt", `${Math.max(0, 14 - scrollY / 28)}deg`);
  addEventListener("scroll", tilt, { passive: true });
  tilt();
  hero.addEventListener("pointermove", (e) => {
    const r = hero.getBoundingClientRect();
    hero.style.setProperty("--mx", `${e.clientX - r.left}px`);
    hero.style.setProperty("--my", `${e.clientY - r.top}px`);
  });
}

/* Trộn đề: đổi chỗ phương án, đáp án đúng (x = 3, id "b") đi theo */
const orders = { 101: "abcd", 102: "cabd", 103: "dcab" };
const list = $(".opts");
$$(".codes button").forEach((btn) => btn.addEventListener("click", () => {
  const items = [...list.children];
  const before = new Map(items.map((li) => [li, li.getBoundingClientRect().top]));
  [...orders[btn.dataset.code]].forEach((id, i) => {
    const li = items.find((x) => x.dataset.id === id);
    li.firstElementChild.textContent = "ABCD"[i];
    list.append(li);
    if (id === "b") $("#key-letter").textContent = "ABCD"[i];
  });
  if (!calm) items.forEach((li) => li.animate(
    [{ transform: `translateY(${before.get(li) - li.getBoundingClientRect().top}px)` }, { transform: "none" }],
    { duration: 420, easing: "cubic-bezier(.22,1,.36,1)" },
  ));
  $("#key-code").textContent = btn.dataset.code;
  $$(".codes button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
}));
