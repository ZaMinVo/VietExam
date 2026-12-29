// Gói cho trình duyệt: mở các module web có chữ ký công bố trong spec stored-data.
import * as teacher from "../../../apps/web/src/teacher/storage.ts";
import * as backup from "../../../apps/web/src/teacher/backup.ts";
import * as student from "../../../apps/web/src/student/storage.ts";
import * as scanner from "../../../apps/web/src/scanner/storage.ts";

const api = { teacher, backup, student, scanner };
export type Api = typeof api;
(globalThis as unknown as { ve: Api }).ve = api;
