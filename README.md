# C2X

CSV / TSV を Excel (.xlsx) に変換するツール。変換はすべて端末内で完結し、ファイルは外部に送信されません。

## なぜ作ったか

無料の Web 版 Excel は CSV を直接開けません。そこで、CSV / TSV を `.xlsx` に変換してから Web 版 Excel にアップロードできるように作りました。

- 変換はブラウザの中だけで行うので、データを外部のサービスに送らずに済みます
- Excel で CSV を直接開くと崩れがちな値（`007` が `7` に、長い数字が `1.23E+15` に）を、文字列のまま保てます
- Shift_JIS の CSV も、文字化けせずに変換できます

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

## ビルドとリリース

GitHub Actions（`.github/workflows/build-desktop.yml`）が、Windows (インストーラー / ポータブル) と macOS (dmg) をビルドします。

| きっかけ | 動作 |
|---|---|
| PR を出す・更新する | ビルドが通るか確認する（ドキュメントだけの変更では動かない）。配布ファイルは実行結果の Artifacts から 14 日間ダウンロードできる |
| Actions タブ → Run workflow | 手動でビルドする |
| タグ `v*` を push | ビルドして、GitHub Releases に配布ファイルを公開する |

リリースの手順:

1. `c2x-desktop/src-tauri/tauri.conf.json` の `version`（あわせて `Cargo.toml`、`package.json`、`csv-to-xlsx/manifest.json`）を上げて、PR でマージする
2. `git tag v1.2.3 && git push origin v1.2.3`（タグはアプリのバージョンと一致させる。違うとビルドが止まる）
3. Releases に「C2X v1.2.3」が作られる

## ライセンス

[MIT License](LICENSE)
