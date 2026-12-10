"use strict";

const $ = (id) => document.getElementById(id);

function log(message, isError) {
  const li = document.createElement("li");
  li.textContent = message;
  if (isError) li.className = "error";
  $("log").prepend(li);
}

// chrome.downloads 経由なら、複数ファイルでも Chrome の「複数ダウンロード」確認に止められない。
// 開始ではなく「完了」まで待つので、途中で失敗したら成功と表示せずエラーにできる。
const pending = new Map(); // downloadId -> { url, resolve, reject }
const hasDownloadsApi = typeof chrome !== "undefined" && !!chrome.downloads;

function finishDownload(id, state, error) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  URL.revokeObjectURL(p.url);
  if (state === "complete") p.resolve();
  else p.reject(new Error("ダウンロードが中断されました" + (error ? `（${error}）` : "")));
}

if (hasDownloadsApi) {
  chrome.downloads.onChanged.addListener((delta) => {
    const state = delta.state && delta.state.current;
    if (state === "complete" || state === "interrupted") {
      finishDownload(delta.id, state, delta.error && delta.error.current);
    }
  });
}

// 戻り値: 保存先のパス（Windows アプリ版のみ）
async function download(blob, name, file) {
  if (window.c2x) { // Windows アプリ (Tauri): 元ファイルと同じフォルダに保存
    return window.c2x.save(window.c2x.pathFor(file), name, await blob.arrayBuffer());
  }
  const url = URL.createObjectURL(blob);
  const safeName = name.replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_").replace(/^\.+/, "_");
  if (hasDownloadsApi) {
    let id;
    try {
      id = await chrome.downloads.download({ url, filename: safeName, conflictAction: "uniquify" });
    } catch (e) {
      // ファイル名を受け付けない場合だけ、下のリンク方式に切り替える。
      // キャンセルやポリシーによる拒否は、そのままエラーにする（二重にダウンロードしない）
      if (!/filename/i.test(String(e && e.message))) {
        URL.revokeObjectURL(url);
        throw e;
      }
    }
    if (id !== undefined) {
      await new Promise((resolve, reject) => {
        pending.set(id, { url, resolve, reject });
        // 登録する前に終わっていた場合に備えて、現在の状態を確認する
        chrome.downloads.search({ id }).then(([item]) => {
          if (!item || item.state === "complete" || item.state === "interrupted") {
            finishDownload(id, item ? item.state : "complete", item && item.error);
          }
        });
      });
      return;
    }
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function handleFiles(files) {
  const options = {
    encoding: $("encoding").value,
    delimiter: $("delimiter").value,
    convertNumbers: $("numbers").checked,
  };
  for (const file of files) {
    try {
      const { blob, rowCount } = await CsvToXlsx.convertToXlsx(file.name, await file.arrayBuffer(), options);
      // ".csv" のように拡張子しかない名前でも、拡張子のないファイルにならないようにする
      const outName = (file.name.replace(/\.[^.]*$/, "") || "output") + ".xlsx";
      const savedTo = await download(blob, outName, file);
      log(`✔ ${file.name} → ${savedTo || outName}（${rowCount} 行）`);
    } catch (e) {
      log(`✖ ${file.name}: ${e.message || e}`, true);
    }
  }
}

$("file").addEventListener("change", (e) => {
  handleFiles([...e.target.files]);
  e.target.value = ""; // 同じファイルを再選択できるように
});

// ページのどこにドロップしても受け付ける（枠の外に落としてもブラウザがファイルを開かないように）
const drop = $("drop");
let dragDepth = 0; // 子要素への出入りで dragleave が発火してもハイライトがちらつかないように数える
const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");

document.addEventListener("dragenter", (e) => {
  e.preventDefault();
  if (!hasFiles(e)) return;
  dragDepth++;
  drop.classList.add("over");
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) drop.classList.remove("over");
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  drop.classList.remove("over");
  handleFiles([...e.dataTransfer.files]);
});

// Windows アプリ版の橋渡し (desktop.js) から呼べるように公開
window.handleFiles = handleFiles;
window.c2xLog = log;
