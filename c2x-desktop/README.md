# C2X デスクトップ版（Windows / macOS）

CSV / TSV を Excel (.xlsx) に変換するデスクトップアプリ（[Tauri](https://tauri.app/) 製・数 MB）。
[Chrome 拡張版](../csv-to-xlsx) と**同じ変換ロジックと画面**を使うので、仕様はまったく同じです。
OS 標準の WebView（Windows 10/11 は WebView2、macOS は WKWebView）を使うため、ブラウザ本体は同梱しません。

## 拡張版との共通部分

`core.js`（CSV パーサ・XLSX 生成）と `converter.*`（画面）は
`../csv-to-xlsx/` を**唯一の正本**とし、ビルド時に `app/` へコピーします（`npm run sync`）。
`app/` は git 管理外です。仕様を変えるときは `csv-to-xlsx/` 側だけを編集してください。
アプリ固有なのは次の 2 つだけです。

| ファイル | 役割 |
|---|---|
| `web/desktop.js` | OS のドラッグ&ドロップ / ファイル選択ダイアログからパスを受け取り、共通の画面に渡す |
| `src-tauri/src/lib.rs` | ファイルの読み込みと保存（Rust）。単体テストあり。保存に失敗したら途中のファイルを消す |

| 項目 | 拡張版 | デスクトップ版 |
|---|---|---|
| 入力 | ページにドロップ / 選択（複数可） | 同じ（ウィンドウのどこでも可） |
| 文字コード・区切り・数値変換・上限・エラー | 共通 | 共通 |
| 保存先 | ブラウザのダウンロードフォルダ | **元ファイルと同じフォルダ** |
| 同名ファイルがある場合 | 連番 | `name (1).xlsx` と連番（上書きしない） |
| 読み書きできるファイル | — | ドロップ/選択したファイルと、その隣への保存だけ（許可の管理は Rust 側） |

## 使い方

**Windows**
- インストーラー版 `C2X_*-setup.exe`: インストールしてスタートメニューから起動（管理者権限は不要）
- ポータブル版 `C2X-Portable.exe`: インストール不要、ダブルクリックで起動

**macOS**（macOS 13.3 以降、Intel / Apple Silicon 両対応）
- `C2X_*.dmg` を開き、`C2X.app` を「アプリケーション」へドラッグ

ウィンドウにファイルをドロップ（またはクリックして選択）すると、同じフォルダに `.xlsx` が作られます。

> 署名していないため、初回起動時に警告が出ます。
> - Windows (SmartScreen): 「詳細情報」→「実行」
> - macOS (Gatekeeper): `C2X.app` を右クリック →「開く」。それでも開けない場合は
>   `xattr -dr com.apple.quarantine /Applications/C2X.app` を実行

## ビルド

要 Node.js 22 以上 と [Rust](https://rustup.rs/)（Windows は Visual Studio Build Tools、macOS は Xcode Command Line Tools も必要。
[Tauri の前提条件](https://tauri.app/start/prerequisites/)を参照）。

```
cd c2x-desktop
npm ci
npm start           # 開発用に起動
npm run dist:win    # Windows 上で実行。インストーラーは src-tauri/target/release/bundle/nsis/、ポータブル版は src-tauri/target/release/c2x.exe
npm run dist:mac    # macOS 上で実行（universal）。src-tauri/target/universal-apple-darwin/release/bundle/dmg/
```

PR のたびに GitHub Actions が自動でビルドします（Actions の実行結果の Artifacts から取得）。
タグ `v*` を push すると GitHub Releases に公開されます。詳しくはリポジトリ直下の README を参照してください。
