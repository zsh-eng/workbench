mod disk;
mod drafts;
mod folder;
#[cfg(feature = "smoke")]
mod smoke;
#[cfg(feature = "sync")]
mod sync;
use disk::{fail, Result};
use drafts::Drafts;
use folder::{Edit, Folder};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Mutex};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State, WebviewWindowBuilder,
};

struct Session {
    folder: Folder,
    drafts: Drafts,
}
#[derive(Default)]
struct Host {
    session: Mutex<Option<Session>>,
    launch_error: Mutex<Option<String>>,
}
impl Host {
    // A second launch can encounter an active writer. Let the existing
    // chooser explain the failure instead of aborting Tauri setup.
    #[cfg(any(not(feature = "smoke"), test))]
    fn launched(&self, result: Result<Value>) {
        *self.launch_error.lock().unwrap() = result.err();
    }
    fn current(&self) -> Result<Option<Value>> {
        if let Some(message) = self.launch_error.lock().map_err(fail)?.take() {
            return Err(message);
        }
        Ok(self
            .session
            .lock()
            .map_err(fail)?
            .as_ref()
            .map(|s| s.folder.mount()))
    }
    fn set(&self, app: &AppHandle, path: PathBuf) -> Result<Value> {
        let storage = app.path().app_local_data_dir().map_err(fail)?;
        self.set_at(path, storage)
    }
    fn set_at(&self, path: PathBuf, storage: PathBuf) -> Result<Value> {
        let folder = Folder::open(&path, &storage)?;
        let drafts = Drafts(storage.join(&folder.id).join("drafts"));
        let mount = folder.mount();
        *self.session.lock().map_err(fail)? = Some(Session { folder, drafts });
        Ok(mount)
    }
    fn access<T>(&self, epoch: &str, f: impl FnOnce(&mut Session) -> Result<T>) -> Result<T> {
        let mut lock = self.session.lock().map_err(fail)?;
        let session = lock
            .as_mut()
            .filter(|s| s.folder.epoch == epoch)
            .ok_or("Folder changed. Reopen the vault.")?;
        f(session)
    }
}
#[tauri::command]
fn current(host: State<Host>) -> Result<Option<Value>> {
    host.current()
}
#[tauri::command]
async fn pick(app: AppHandle, host: State<'_, Host>) -> Result<Option<Value>> {
    let path = rfd::AsyncFileDialog::new()
        .set_title("Open a Markdown vault")
        .pick_folder()
        .await;
    path.map(|file| host.set(&app, file.path().to_owned()))
        .transpose()
}
#[tauri::command(async)]
fn changes(host: State<Host>, epoch: String, after: u64, rescan: bool) -> Result<Value> {
    host.access(&epoch, |s| s.folder.changes(after, rescan))
}
#[tauri::command(async)]
fn commit(
    host: State<Host>,
    epoch: String,
    entry: Edit,
    revision: Option<String>,
) -> Result<Value> {
    host.access(&epoch, |s| s.folder.commit(entry, revision))
}
#[tauri::command(async)]
fn blob(host: State<Host>, epoch: String, digest: String) -> Result<Response> {
    host.access(&epoch, |s| s.folder.blob(&digest).map(Response::new))
}
#[tauri::command(async)]
fn stage(host: State<Host>, request: Request<'_>) -> Result<String> {
    let epoch = request
        .headers()
        .get("x-damai-epoch")
        .and_then(|v| v.to_str().ok())
        .ok_or("Missing folder")?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Expected bytes".into());
    };
    host.access(epoch, |s| s.folder.stage(data.clone()))
}
#[tauri::command(async)]
fn journal(host: State<Host>, epoch: String, action: String, draft: Value) -> Result<Value> {
    host.access(&epoch, |s| match action.as_str() {
        "list" => Ok(json!(s.drafts.all()?)),
        "get" => s.drafts.get(
            draft["actor"].as_str().unwrap_or_default(),
            draft["id"].as_str().unwrap_or_default(),
        ),
        "save" | "retire" => s
            .drafts
            .update(draft, action == "retire")
            .map(|_| Value::Null),
        _ => Err("Unknown draft action".into()),
    })
}
// The renderer supplies a suggested name only. The system dialog chooses
// the destination, and publishing a copy never overwrites another file.
#[tauri::command]
async fn save_copy(request: Request<'_>) -> Result<bool> {
    let name = request
        .headers()
        .get("x-damai-name")
        .and_then(|v| v.to_str().ok())
        .ok_or("Missing file name")?;
    let name = percent_encoding::percent_decode_str(name)
        .decode_utf8()
        .map_err(fail)?;
    if name.contains('/') || !disk::valid(&name) {
        return Err("Invalid file name".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected file bytes".into());
    };
    if bytes.len() as u64 > disk::MAX_ASSET {
        return Err("Desktop exports are limited to 128 MiB.".into());
    }
    let Some(out) = rfd::AsyncFileDialog::new()
        .set_file_name(name.as_ref())
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let target = out.path();
    let parent = disk::root(target.parent().ok_or("Choose a destination folder")?)?;
    let filename = target
        .file_name()
        .and_then(|x| x.to_str())
        .ok_or("Choose a file name")?;
    disk::publish(&parent, filename, bytes, None).map_err(|e| {
        if e == disk::STALE {
            "Choose an unused file name for the copy.".to_string()
        } else {
            e
        }
    })?;
    Ok(true)
}

#[tauri::command]
fn finish(app: AppHandle) {
    #[cfg(feature = "smoke")]
    if !smoke::saved_on_exit(&app) {
        eprintln!("WebView exited before the last edit reached disk");
        return app.exit(1);
    }
    app.exit(0)
}
#[cfg(feature = "sync")]
#[tauri::command(async)]
fn native_sync(base: Option<String>, local: Option<String>, peer: Option<String>) -> Result<Value> {
    sync::reconcile(base, local, peer)
}
fn request_quit(web: &tauri::WebviewWindow) {
    let _ =
        web.eval("window.damaiQuit ? window.damaiQuit() : window.__TAURI__.core.invoke('finish')");
}

// The stock File and Window menus both claim Cmd+W as Close Window.
// Let the editor handle that chord through its usual keymap instead.
fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItem, SubmenuBuilder, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
    let close = MenuItem::with_id(app, "close-pane", "Close Pane", true, Some("Cmd+W"))?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("Cmd+,"))?;
    MenuBuilder::new(app)
        .item(
            &SubmenuBuilder::new(app, "Damai Desktop")
                .about(None)
                .separator()
                .item(&settings)
                .separator()
                .services()
                .separator()
                .hide()
                .hide_others()
                .show_all()
                .separator()
                .quit()
                .build()?,
        )
        .item(&SubmenuBuilder::new(app, "File").item(&close).build()?)
        .item(
            &SubmenuBuilder::new(app, "Edit")
                .undo()
                .redo()
                .separator()
                .cut()
                .copy()
                .paste()
                .select_all()
                .build()?,
        )
        .item(&SubmenuBuilder::new(app, "View").fullscreen().build()?)
        .item(
            &SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window")
                .minimize()
                .maximize()
                .build()?,
        )
        .item(&SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "Help").build()?)
        .build()
}
fn main() {
    let builder = tauri::Builder::default()
        .manage(Host::default())
        .menu(menu)
        .on_menu_event(|app, event| {
            let key = match event.id().as_ref() {
                "close-pane" => "KeyW",
                "settings" => "Comma",
                _ => return,
            };
            if let Some(web) = app.get_webview_window("main") {
                let _ = web.eval(format!("window.damaiShortcut?.('{key}')"));
            }
        });
    #[cfg(feature = "sync")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        current,
        pick,
        changes,
        commit,
        blob,
        stage,
        journal,
        finish,
        save_copy,
        native_sync
    ]);
    #[cfg(not(feature = "sync"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        current, pick, changes, commit, blob, stage, journal, finish, save_copy
    ]);
    let app = builder
        .setup(|app| {
            #[cfg(not(feature = "smoke"))]
            let mut args = std::env::args_os().skip(1);
            #[cfg(not(feature = "smoke"))]
            if args.next().as_deref() == Some(std::ffi::OsStr::new("--vault")) {
                let host = app.state::<Host>();
                host.launched(match args.next() {
                    Some(path) => host.set(app.handle(), path.into()),
                    None => Err("Supply a vault directory".into()),
                });
            }
            let window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_navigation(|url| url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            #[cfg(feature = "smoke")]
            let window = smoke::install(window, app);
            let window = window.build()?;
            let web = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    request_quit(&web);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("create Damai");
    app.run(|app, event| {
        if let tauri::RunEvent::ExitRequested {
            api, code: None, ..
        } = event
        {
            if let Some(web) = app.get_webview_window("main") {
                api.prevent_exit();
                request_quit(&web);
            }
        }
    });
}

#[cfg(test)]
mod tests;
