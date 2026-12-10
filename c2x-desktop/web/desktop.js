// Tauri (WebView2) 用の橋渡し。共通の converter.js が使う window.c2x を用意し、
// ブラウザのドロップ/ファイル選択の代わりに OS ネイティブのものからパスを受け取る。
// 読み書きできるのは「ユーザーがドロップ/選択したファイル」だけ（許可の登録は Rust 側で行う）。
"use strict";
(function () {
  const tauri = window.__TAURI__;
  if (!tauri) return;
  const { invoke } = tauri.core;
  const fail = (what) => (e) => window.c2xLog(`${what}: ${e && e.message ? e.message : e}`, true);

  const baseName = (p) => p.split(/[\\/]/).pop();
  const toFile = (path) => ({
    name: baseName(path),
    path,
    arrayBuffer: () => invoke("read_file", { path }), // ArrayBuffer が返る
  });

  window.c2x = {
    pathFor: (file) => file.path,
    // 元ファイルと同じフォルダに保存し、実際に保存したパスを返す
    save: (sourcePath, outName, data) =>
      invoke("save_file", new Uint8Array(data), {
        headers: { "x-source": encodeURIComponent(sourcePath), "x-name": encodeURIComponent(outName) },
      }),
  };

  const drop = () => document.getElementById("drop");
  const run = (paths) => paths && paths.length && window.handleFiles(paths.map(toFile));

  // ドロップされたファイル: Rust が許可リストに登録してから通知してくる
  tauri.event.listen("c2x-files", (event) => run(event.payload))
    .catch(fail("ドラッグ&ドロップを有効にできませんでした"));

  // ドラッグ中のハイライトだけ（ウィンドウ内のどこでも可）
  tauri.webview.getCurrentWebview().onDragDropEvent((event) => {
    const { type } = event.payload;
    if (type === "enter" || type === "over") drop().classList.add("over");
    else drop().classList.remove("over");
  }).catch(fail("ドラッグ&ドロップを有効にできませんでした"));

  // クリック: ブラウザの input ではなくネイティブのファイル選択ダイアログ（パスが取れる）
  let picking = false; // ダブルクリックでダイアログが二重に開かないように
  document.addEventListener("click", async (e) => {
    if (!e.target.closest("#drop")) return;
    e.preventDefault();
    if (picking) return;
    picking = true;
    try {
      run(await invoke("pick_files"));
    } catch (err) {
      fail("ファイルを選択できませんでした")(err);
    } finally {
      picking = false;
    }
  }, true);
})();
