# C2X

CSV / TSV を Excel (.xlsx) に変換するツール。変換はすべて端末内で完結し、ファイルは外部に送信されません。

| 形態 | フォルダ | 内容 |
|---|---|---|
| Chrome 拡張 | [`csv-to-xlsx/`](csv-to-xlsx) | 外部ライブラリなし（Manifest V3）。変換ロジックと画面の**正本** |
| デスクトップ版 (Windows / macOS) | [`c2x-desktop/`](c2x-desktop) | [Tauri](https://tauri.app/) 製・数 MB。拡張と同じ変換ロジックと画面をビルド時にコピーして使う |

## 特徴

- UTF-8 / Shift_JIS / UTF-16 (BOM 付き) を自動判定、区切り文字は拡張子から自動判定
- 引用符内のカンマ・改行に対応（RFC 4180）
- 数値は数値セルに。先頭ゼロ付き・16 桁以上・Excel の範囲外の数値は文字列のまま保持
- 100 万行・100MB 級の CSV もストリーミングで変換

詳しくは各フォルダの README を参照してください。変換仕様を変えるときは `csv-to-xlsx/` だけを編集します
（デスクトップ版はビルド時にそこからコピーされます）。

## ビルド

GitHub の Actions タブ →「Build C2X desktop apps」→ Run workflow で、Windows (インストーラー / ポータブル) と
macOS (dmg) の配布ファイルを作れます。
