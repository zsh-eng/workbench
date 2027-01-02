use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
};
use tempfile::TempDir;
use uuid::Uuid;
struct Vault {
    dir: TempDir,
    app: TempDir,
}
impl Vault {
    fn new() -> Self {
        Self {
            dir: tempfile::tempdir().unwrap(),
            app: tempfile::tempdir().unwrap(),
        }
    }
    fn open(&self) -> Folder {
        Folder::open(self.dir.path(), self.app.path()).unwrap()
    }
    fn file(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }
}
fn list(f: &mut Folder) -> Vec<Value> {
    f.changes(0, true).unwrap()["items"]
        .as_array()
        .unwrap()
        .clone()
}
fn save(f: &mut Folder, v: &Value) -> Result<Value> {
    f.commit(
        serde_json::from_value(v.clone()).unwrap(),
        v["revision"].as_str().map(str::to_owned),
    )
}
fn create(path: &str, text: &str) -> Value {
    json!({"id":Uuid::new_v4().to_string(),"path":path,"text":text,"kind":"note","deleted":false})
}

#[test]
fn confines_unsafe_paths_links_and_hidden_files() {
    let v = Vault::new();
    let outside = tempfile::tempdir().unwrap();
    let secret = outside.path().join("secret.md");
    fs::write(&secret, "secret").unwrap();
    fs::create_dir(v.file(".obsidian")).unwrap();
    fs::write(v.file(".obsidian/hidden.md"), "x").unwrap();
    symlink(outside.path(), v.file("alias")).unwrap();
    symlink(&secret, v.file("sym.md")).unwrap();
    fs::hard_link(&secret, v.file("hard.md")).unwrap();
    let mut f = v.open();
    assert!(list(&mut f).is_empty());
    for path in [
        "../secret.md",
        "/secret.md",
        "alias/secret.md",
        ".git/test.md",
        ".obsidian/x.md",
        "missing//x.md",
        "node_modules/q.md",
        "sym.md",
        "hard.md",
        "a/../../x.md",
        "a\\b.md",
    ] {
        assert!(save(&mut f, &create(path, "changed")).is_err(), "{path}");
    }
    assert_eq!(fs::read_to_string(secret).unwrap(), "secret");
}
#[test]
fn preserve_encoding_permissions_and_disk_revision() {
    let v = Vault::new();
    let mut f = v.open();
    let mut a = create("Notes/茶.md", "first\n🌊\nthird\n");
    a["encoding"] = json!({"bom":true,"eol":"crlf","endings":"120"});
    let mut a = save(&mut f, &a).unwrap();
    let path = v.file("Notes/茶.md");
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "\u{feff}first\r\n🌊\rthird\n"
    );
    fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
    a["text"] = "next\n🌊\nlast\n".into();
    let mut b = save(&mut f, &a).unwrap();
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "\u{feff}next\r\n🌊\rlast\n"
    );
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o640
    );
    b["text"] = "editor".into();
    fs::write(&path, "external").unwrap();
    assert_eq!(save(&mut f, &b).unwrap_err(), disk::STALE);
    assert_eq!(fs::read_to_string(path).unwrap(), "external");
    assert!(save(&mut f, &create("Ambiguous.md", "\u{feff}ambiguous")).is_err());
}
#[test]
fn read_only_files_are_not_replaced() {
    let v = Vault::new();
    let mut f = v.open();
    let mut row = save(&mut f, &create("Log.md", "one")).unwrap();
    fs::set_permissions(v.file("Log.md"), fs::Permissions::from_mode(0o444)).unwrap();
    row["text"] = "two".into();
    assert!(save(&mut f, &row).is_err());
    assert_eq!(fs::read_to_string(v.file("Log.md")).unwrap(), "one");
}
#[test]
fn stale_exchange_rolls_back_without_clobbering_the_other_writer() {
    let v = Vault::new();
    fs::write(v.file("A.md"), "external").unwrap();
    let root = disk::root(v.dir.path()).unwrap();
    assert_eq!(
        disk::publish(&root, "A.md", b"new", Some(("old", 0o600))).unwrap_err(),
        disk::STALE
    );
    assert_eq!(fs::read_to_string(v.file("A.md")).unwrap(), "external");
    assert!(disk::publish(&root, "A.md", b"new", None).is_err());
}
#[test]
fn external_rename_and_path_reuse_keep_the_correct_identity() {
    let v = Vault::new();
    let mut f = v.open();
    fs::write(v.file("A.md"), "first").unwrap();
    let id = list(&mut f)[0]["id"].clone();
    fs::rename(v.file("A.md"), v.file("B.md")).unwrap();
    fs::write(v.file("A.md"), "second").unwrap();
    let rows = list(&mut f);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows.iter().find(|r| r["id"] == id).unwrap()["path"], "B.md");
    fs::rename(v.file("B.md"), v.file("temp")).unwrap();
    fs::rename(v.file("A.md"), v.file("B.md")).unwrap();
    fs::rename(v.file("temp"), v.file("A.md")).unwrap();
    let swapped = list(&mut f);
    assert_eq!(
        swapped.iter().find(|r| r["id"] == id).unwrap()["text"],
        "first"
    );
    fs::remove_file(v.file("A.md")).unwrap();
    list(&mut f);
    fs::write(v.file("A.md"), "unrelated").unwrap();
    assert!(list(&mut f).iter().all(|r| r["id"] != id));
}
#[test]
fn trash_and_live_notes_never_share_an_id_after_restart() {
    let v = Vault::new();
    let mut f = v.open();
    fs::write(v.file("A.md"), "one").unwrap();
    let mut a = list(&mut f).remove(0);
    a["deleted"] = true.into();
    save(&mut f, &a).unwrap();
    let b = save(&mut f, &create("A.md", "two")).unwrap();
    assert!(Folder::open(v.dir.path(), v.app.path()).is_err());
    drop(f);
    for _ in 0..3 {
        let mut f = v.open();
        let rows = list(&mut f);
        assert_eq!(rows.len(), 2);
        assert!(rows
            .iter()
            .any(|r| r["id"] == b["id"] && r["text"] == "two" && r["deleted"] == false));
        let mut old = rows.iter().find(|r| r["id"] == a["id"]).unwrap().clone();
        old["deleted"] = false.into();
        assert!(save(&mut f, &old).is_err());
    }
    let mut f = v.open();
    let mut live = list(&mut f)
        .into_iter()
        .find(|r| r["id"] == b["id"])
        .unwrap();
    live["path"] = "Sub/moved.md".into();
    save(&mut f, &live).unwrap();
    drop(f);
    let mut f = v.open();
    let rows = list(&mut f);
    let mut old = rows.iter().find(|r| r["id"] == a["id"]).unwrap().clone();
    old["deleted"] = false.into();
    save(&mut f, &old).unwrap();
    assert_eq!(fs::read_to_string(v.file("A.md")).unwrap(), "one");
    assert_eq!(fs::read_to_string(v.file("Sub/moved.md")).unwrap(), "two");
}
#[test]
fn draft_recovery_is_ordered_and_private() {
    let v = Vault::new();
    let drafts = Drafts(v.app.path().join("drafts"));
    let uuid = || Uuid::new_v4().to_string();
    let one = json!({"id":uuid(),"actor":uuid(),"order":1,"token":uuid(),"text":"old"});
    let mut two = one.clone();
    two["order"] = 2.into();
    two["token"] = uuid().into();
    two["text"] = "new".into();
    drafts.update(two.clone(), false).unwrap();
    drafts.update(one.clone(), false).unwrap();
    drafts.update(one, true).unwrap();
    assert_eq!(drafts.all().unwrap(), vec![two.clone()]);
    drafts.update(two, true).unwrap();
    assert!(drafts.all().unwrap().is_empty());
    assert_eq!(fs::read_dir(v.dir.path()).unwrap().count(), 0);
}
#[cfg(feature = "sync")]
#[test]
fn native_offline_replicas_converge_and_replays_are_idempotent() {
    use crate::sync::reconcile;
    let base = reconcile(None, Some("coast 🌊".into()), None).unwrap();
    let field = |v: &Value, k: &str| Some(v[k].as_str().unwrap().to_owned());
    let a = reconcile(field(&base, "snapshot"), Some("west coast 🌊".into()), None).unwrap();
    let b = reconcile(
        field(&base, "snapshot"),
        Some("coast 🌊 today".into()),
        None,
    )
    .unwrap();
    let ab = reconcile(field(&a, "snapshot"), None, field(&b, "updates")).unwrap();
    let ba = reconcile(field(&b, "snapshot"), None, field(&a, "updates")).unwrap();
    assert_eq!(ab["text"], "west coast 🌊 today");
    assert_eq!(ab["text"], ba["text"]);
    assert_eq!(
        reconcile(field(&ab, "snapshot"), None, field(&b, "updates")).unwrap()["text"],
        ab["text"]
    );
    assert!(reconcile(None, None, Some("invalid".into())).is_err());
}

#[test]
fn locked_launch_reports_once_and_allows_a_new_choice() {
    let v = Vault::new();
    let writer = v.open();
    let host = Host::default();
    let mount = || host.set_at(v.dir.path().to_owned(), v.app.path().to_owned());
    host.launched(mount());
    assert!(host.current().unwrap_err().contains("already open"));
    assert!(host.current().unwrap().is_none());
    drop(writer);
    mount().unwrap();
    assert!(host.current().unwrap().is_some());
}

#[test]
fn isolates_storage_and_rejects_a_second_writer() {
    let v = Vault::new();
    let f = v.open();
    assert!(Folder::open(v.dir.path(), v.app.path()).is_err());
    assert!(Folder::open(v.dir.path(), v.dir.path()).is_err());
    assert!(Folder::open(v.app.path(), v.app.path()).is_err());
    drop(f);
    let _reopened = v.open();
}
