/**
 * Kiểm bản mới. Không import Electron để test được; `main.ts` đưa vào các hàm thật.
 * Phản hồi của GitHub là đầu vào không tin cậy: chỉ lấy tag đã kiểm, địa chỉ trang tải tự ghép.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const RELEASES_URL = "https://api.github.com/repos/ZaMinVo/VietExam/releases?per_page=20";
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;

/** Mọi chữ người dùng nhìn thấy. */
export const UPDATE_TEXT = {
  helpMenu: "Trợ giúp",
  checkItem: "Kiểm tra bản mới…",
  open: "Mở trang tải",
  later: "Để sau",
  close: "Đóng",
  available: (next: string) => `Đã có VietExam ${next}`,
  availableDetail: (current: string) => `Bạn đang dùng phiên bản ${current}.`,
  latest: (current: string) => `Bạn đang dùng bản mới nhất (${current}).`,
  failed: "Chưa kiểm được bản mới. Hãy thử lại sau.",
};

const ASSET_SUFFIX: Partial<Record<NodeJS.Platform, string>> = { darwin: ".dmg", win32: ".exe", linux: ".AppImage" };

type Version = [number, number, number];

function parseVersion(text: unknown, pattern: RegExp): Version | null {
  const match = typeof text === "string" ? pattern.exec(text) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Tag của bản lớn nhất, mới hơn `current` và có tệp cho `platform`; ném lỗi nếu phản hồi không phải danh sách. */
export function findUpdate(releases: unknown, current: string, platform: NodeJS.Platform): string | null {
  if (!Array.isArray(releases)) throw new Error("phản hồi không phải danh sách bản phát hành");
  let best = parseVersion(current, /^(\d+)\.(\d+)\.(\d+)/);
  if (!best) throw new Error("không đọc được phiên bản đang dùng");
  const suffix = ASSET_SUFFIX[platform];
  let tag: string | null = null;
  for (const item of releases as unknown[]) {
    const { tag_name, draft, assets } = (item ?? {}) as { tag_name?: unknown; draft?: unknown; assets?: unknown };
    const version = parseVersion(tag_name, /^v(\d+)\.(\d+)\.(\d+)$/);
    if (!version || draft !== false || !suffix || !Array.isArray(assets)) continue;
    const usable = (assets as unknown[]).some((asset) => {
      const name = (asset as { name?: unknown } | null)?.name;
      return typeof name === "string" && name.endsWith(suffix);
    });
    if (usable && compare(version, best) > 0) {
      best = version;
      tag = tag_name as string;
    }
  }
  return tag;
}

export function releasePageUrl(tag: string): string {
  return `https://github.com/ZaMinVo/VietExam/releases/tag/${tag}`;
}

export interface UpdateMessage {
  message: string;
  detail?: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

export interface UpdateCheckerDeps {
  currentVersion: string;
  platform: NodeJS.Platform;
  /** Tệp ghi thời điểm kiểm gần nhất. */
  stateFile: string;
  now: () => number;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  showMessage: (message: UpdateMessage) => Promise<{ response: number }>;
  openExternal: (url: string) => Promise<void>;
}

export function createUpdateChecker(deps: UpdateCheckerDeps) {
  function checkedRecently(): boolean {
    try {
      const { checkedAt } = JSON.parse(readFileSync(deps.stateFile, "utf8")) as { checkedAt?: unknown };
      if (typeof checkedAt !== "number") return false;
      const age = deps.now() - checkedAt;
      return age >= 0 && age < CHECK_INTERVAL_MS;
    } catch {
      return false;
    }
  }

  /** Ghi trước khi gọi, để lần kiểm thất bại cũng tính. */
  function remember(): boolean {
    try {
      mkdirSync(dirname(deps.stateFile), { recursive: true });
      writeFileSync(deps.stateFile, JSON.stringify({ checkedAt: deps.now() }));
      return true;
    } catch {
      return false;
    }
  }

  async function latest(): Promise<string | null> {
    const response = await deps.fetch(RELEASES_URL, {
      method: "GET",
      headers: { accept: "application/vnd.github+json" },
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`GitHub trả ${response.status}`);
    return findUpdate(await response.json(), deps.currentVersion, deps.platform);
  }

  async function offer(tag: string): Promise<void> {
    const { response } = await deps.showMessage({
      message: UPDATE_TEXT.available(tag.slice(1)),
      detail: UPDATE_TEXT.availableDetail(deps.currentVersion),
      buttons: [UPDATE_TEXT.open, UPDATE_TEXT.later],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) await deps.openExternal(releasePageUrl(tag));
  }

  const inform = (message: string) =>
    deps.showMessage({ message, buttons: [UPDATE_TEXT.close], defaultId: 0, cancelId: 0 });

  return {
    /** Tự kiểm khi mở app: tối đa một lần mỗi 24 giờ, lỗi thì im lặng. */
    async checkOnStart(): Promise<void> {
      if (checkedRecently() || !remember()) return;
      try {
        const tag = await latest();
        if (tag) await offer(tag);
      } catch {
        // Mất mạng, hết hạn chờ, bị giới hạn lượt gọi: không làm phiền giáo viên.
      }
    },
    /** Giáo viên bấm trong menu: luôn kiểm và luôn trả lời. */
    async checkNow(): Promise<void> {
      remember();
      let tag: string | null;
      try {
        tag = await latest();
      } catch {
        await inform(UPDATE_TEXT.failed);
        return;
      }
      if (tag) await offer(tag);
      else await inform(UPDATE_TEXT.latest(deps.currentVersion));
    },
  };
}
