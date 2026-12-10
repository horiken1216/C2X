use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State};

/// ユーザーがドロップ/選択したファイルの一覧。読み書きはここに載っているファイルに限る
/// （画面側のスクリプトが任意のパスを読んだり、その隣にファイルを作ったりできないように）。
#[derive(Default)]
struct Allowed(Mutex<HashSet<PathBuf>>);

impl Allowed {
    fn allow<I: IntoIterator<Item = PathBuf>>(&self, paths: I) {
        self.0.lock().unwrap().extend(paths);
    }

    fn check(&self, path: &Path) -> Result<(), String> {
        if self.0.lock().unwrap().contains(path) {
            Ok(())
        } else {
            Err("ドロップまたは選択されたファイル以外は扱えません".to_string())
        }
    }
}

/// Windows で使えない文字を `_` にし、パス区切りを含めない安全なファイル名にする。
/// 先頭のドットは `_` に置き換える（拡張版の保存名と同じ規則）。
fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim();
    let rest = trimmed.trim_start_matches('.');
    if rest.is_empty() {
        "output.xlsx".to_string()
    } else if rest.len() != trimmed.len() {
        format!("_{rest}")
    } else {
        rest.to_string()
    }
}

/// 新規ファイルを作って `write` で書き込む。書き込みに失敗したら作ったファイルを消す
/// （途中までのファイルが残って、次回は連番側に逃げる、という状態を避ける）。
fn create_and_write<F>(target: &Path, write: F) -> std::io::Result<()>
where
    F: FnOnce(&mut File) -> std::io::Result<()>,
{
    // create_new: 既に存在すれば AlreadyExists で失敗する（競合しても上書きしない）
    let mut file = OpenOptions::new().write(true).create_new(true).open(target)?;
    let result = write(&mut file).and_then(|_| file.flush());
    if result.is_err() {
        drop(file);
        let _ = fs::remove_file(target);
    }
    result
}

/// 既存ファイルは上書きせず `name (1).ext`, `name (2).ext` … と連番にして書き込む。
fn write_unique(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let p = Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| name.to_string());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();

    for n in 0..1000 {
        let file = if n == 0 { name.to_string() } else { format!("{stem} ({n}){ext}") };
        let target = dir.join(file);
        match create_and_write(&target, |f| f.write_all(bytes)) {
            Ok(()) => return Ok(target),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("保存できませんでした: {e}")),
        }
    }
    Err("同名ファイルが多すぎて保存できません".to_string())
}

fn path_strings(paths: &[PathBuf]) -> Vec<String> {
    paths.iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

/// ネイティブのファイル選択ダイアログ。選ばれたファイルを許可リストに登録して返す。
#[tauri::command]
async fn pick_files(app: tauri::AppHandle, allowed: State<'_, Allowed>) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("CSV / TSV", &["csv", "tsv", "tab", "txt"])
        .blocking_pick_files();
    let paths: Vec<PathBuf> = picked.unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect();
    allowed.allow(paths.clone());
    Ok(path_strings(&paths))
}

// (async): 同期のコマンドはメインスレッドで動き、大きいファイルの読み書き中に画面が固まるため
#[tauri::command(async)]
fn read_file(path: String, allowed: State<'_, Allowed>) -> Result<Response, String> {
    allowed.check(Path::new(&path))?;
    fs::read(&path).map(Response::new).map_err(|e| format!("読み込めませんでした: {e}"))
}

/// 本文: xlsx のバイト列。ヘッダ x-source: 元ファイルのパス, x-name: 出力ファイル名 (どちらも URL エンコード)。
#[tauri::command(async)]
fn save_file(request: Request<'_>, allowed: State<'_, Allowed>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("データが不正です".to_string());
    };
    let header = |key: &str| -> Result<String, String> {
        let value = request.headers().get(key).and_then(|v| v.to_str().ok()).ok_or("保存先を特定できませんでした")?;
        Ok(percent_decode_str(value).decode_utf8_lossy().into_owned())
    };
    let source = PathBuf::from(header("x-source")?);
    allowed.check(&source)?;
    let dir = source.parent().filter(|d| !d.as_os_str().is_empty()).ok_or("保存先を特定できませんでした")?;
    let target = write_unique(dir, &sanitize(&header("x-name")?), bytes)?;
    Ok(target.to_string_lossy().into_owned())
}

/// 自動テスト専用 (`--features e2e`)。ネイティブのダイアログ/ドロップを操作できないため、ファイルを直接許可する。
#[cfg(feature = "e2e")]
#[tauri::command]
fn e2e_allow(path: String, allowed: State<'_, Allowed>) {
    allowed.allow([PathBuf::from(path)]);
}

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Allowed::default())
        .on_window_event(|window, event| {
            // ドロップされたファイルは、ここで許可リストに登録してから画面へ通知する
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                window.state::<Allowed>().allow(paths.iter().cloned());
                let _ = window.emit("c2x-files", path_strings(paths));
            }
        });

    #[cfg(not(feature = "e2e"))]
    let builder = builder.invoke_handler(tauri::generate_handler![pick_files, read_file, save_file]);
    #[cfg(feature = "e2e")]
    let builder = builder.invoke_handler(tauri::generate_handler![pick_files, read_file, save_file, e2e_allow]);

    builder.run(tauri::generate_context!()).expect("C2X の起動に失敗しました");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("c2x-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitize_replaces_forbidden_characters() {
        assert_eq!(sanitize("a:b*c.xlsx"), "a_b_c.xlsx");
        // パス区切りは "_" になり、フォルダを抜けられない
        assert_eq!(sanitize("../evil.xlsx"), "__evil.xlsx");
        assert_eq!(sanitize("..\\evil.xlsx"), "__evil.xlsx");
        assert_eq!(sanitize("日本語.xlsx"), "日本語.xlsx");
        assert_eq!(sanitize("   "), "output.xlsx");
        assert_eq!(sanitize("..."), "output.xlsx");
    }

    #[test]
    fn sanitize_never_drops_the_extension_dot_of_a_dotfile_name() {
        // 先頭のドットは "_" に置き換える（拡張版と同じ）。".xlsx" が "xlsx" にならない
        assert_eq!(sanitize(".hidden.xlsx"), "_hidden.xlsx");
        assert_eq!(sanitize(".xlsx"), "_xlsx");
    }

    #[test]
    fn write_unique_numbers_existing_files_and_never_overwrites() {
        let dir = temp_dir("unique");
        let a = write_unique(&dir, "data.xlsx", b"one").unwrap();
        let b = write_unique(&dir, "data.xlsx", b"two").unwrap();
        let c = write_unique(&dir, "data.xlsx", b"three").unwrap();
        assert_eq!(a.file_name().unwrap(), "data.xlsx");
        assert_eq!(b.file_name().unwrap(), "data (1).xlsx");
        assert_eq!(c.file_name().unwrap(), "data (2).xlsx");
        assert_eq!(fs::read(&a).unwrap(), b"one");
        assert_eq!(fs::read(&b).unwrap(), b"two");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_unique_fails_for_missing_directory() {
        let dir = temp_dir("missing").join("nope");
        assert!(write_unique(&dir, "x.xlsx", b"x").is_err());
    }

    #[test]
    fn failed_write_removes_the_partial_file() {
        let dir = temp_dir("partial");
        let target = dir.join("data.xlsx");
        let err = create_and_write(&target, |f| {
            f.write_all(b"half")?;
            Err(std::io::Error::new(std::io::ErrorKind::Other, "disk full"))
        });
        assert!(err.is_err());
        assert!(!target.exists(), "途中までのファイルが残っている");
        // 残骸がないので、次は連番にならず元の名前で保存できる
        assert_eq!(write_unique(&dir, "data.xlsx", b"ok").unwrap(), target);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_allowed_paths_pass_the_check() {
        let allowed = Allowed::default();
        let picked = PathBuf::from("/data/picked.csv");
        assert!(allowed.check(&picked).is_err());
        allowed.allow([picked.clone()]);
        assert!(allowed.check(&picked).is_ok());
        assert!(allowed.check(Path::new("/data/other.csv")).is_err());
        assert!(allowed.check(Path::new("/data/../etc/passwd")).is_err());
    }
}
