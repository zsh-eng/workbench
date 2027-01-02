// Test-only WebKit harness. Never attach it to a user-provided path.
use super::*;
use std::fs;
struct Fixture(PathBuf);
pub fn saved_on_exit(app: &AppHandle) -> bool {
    let path = &app.state::<Fixture>().0;
    if fs::read_to_string(path).unwrap_or_default() != "Edit at quit" {
        return false;
    }
    println!(
        "PASS WebKit guides, plugins, split/close, chooser, folder editing, external change, binary IPC, isolation and quit"
    );
    true
}

pub fn install<'a>(
    window: WebviewWindowBuilder<'a, tauri::Wry, tauri::App>,
    app: &'a tauri::App,
) -> WebviewWindowBuilder<'a, tauri::Wry, tauri::App> {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join(".obsidian")).unwrap();
    fs::create_dir(dir.path().join("Empty")).unwrap();
    fs::write(dir.path().join(".obsidian/settings.json"), "untouched").unwrap();
    fs::create_dir(dir.path().join("Walks")).unwrap();
    fs::write(dir.path().join("Walks/Fixture.md"), "---\ncreation date: 2027-01-02 00:19\n---\n\nBefore\n\n~~~ts\nfunction tide(n:number){return n>2}\n~~~").unwrap();
    app.manage(Fixture(dir.path().join("Walks/Fixture.md")));
    let storage = tempfile::tempdir().unwrap();
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(35));
        eprintln!("WebView timed out");
        handle.exit(1);
    });
    use std::time::Duration;
    let window = window.initialization_script(if cfg!(feature = "sync") {
        "window.hasNativeSync = true"
    } else {
        "window.hasNativeSync = false"
    });
    window
        .initialization_script(include_str!("smoke.js"))
        .on_document_title_changed(move |web, title| {
            if title == "dm-open" {
                web.state::<Host>()
                    .set_at(dir.path().to_owned(), storage.path().to_owned())
                    .unwrap();
                web.eval("location.reload()").unwrap();
            } else if title == "dm-save" {
                let path = dir.path().join("Walks/Fixture.md");
                let handle = web.app_handle().clone();
                std::thread::spawn(move || {
                    for _ in 0..100 {
                        if fs::read_to_string(&path).unwrap_or_default() == "From WebKit 🌊" {
                            println!("Saved UTF-8 from editor");
                            fs::write(path, "Outside write").unwrap();
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(75))
                    }
                    eprintln!(
                        "Expected editor changes on disk. Got {:?}",
                        fs::read_to_string(path)
                    );
                    handle.exit(1);
                });
            } else if title == "dm-pass" {
                assert_eq!(
                    fs::read_to_string(dir.path().join(".obsidian/settings.json")).unwrap(),
                    "untouched"
                );
                web.close().unwrap();
            } else if title.starts_with("dm-fail:") {
                eprintln!("{title}");
                web.app_handle().exit(1);
            }
        })
}
