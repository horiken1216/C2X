// Chrome 拡張 (../csv-to-xlsx) の変換ロジックと画面をそのままコピーする。
// 変換仕様の正本は拡張側の core.js / converter.* に 1 つだけ置き、アプリ側では編集しない。
// アプリ固有の web/desktop.js（Tauri との橋渡し）だけを足し、ページは Tauri の既定どおり index.html として置く。
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const src = path.join(root, "..", "csv-to-xlsx");
const dst = path.join(root, "app");

fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(path.join(dst, "icons"), { recursive: true });
for (const f of ["core.js", "converter.css", "converter.js"]) {
  fs.copyFileSync(path.join(src, f), path.join(dst, f));
}
fs.copyFileSync(path.join(src, "icons", "icon32.png"), path.join(dst, "icons", "icon32.png"));
fs.copyFileSync(path.join(root, "web", "desktop.js"), path.join(dst, "desktop.js"));

const marker = '<script src="converter.js"></script>';
const html = fs.readFileSync(path.join(src, "converter.html"), "utf8");
if (!html.includes(marker)) throw new Error("converter.html に " + marker + " が見つかりません");
fs.writeFileSync(path.join(dst, "index.html"), html.replace(marker, '<script src="desktop.js"></script>\n' + marker));

console.log("synced shared files from csv-to-xlsx/ -> app/");
