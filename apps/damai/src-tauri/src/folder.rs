use crate::disk::{self, fail, hash, inode, revision, Result, STALE};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{File, Metadata},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use uuid::Uuid;

#[derive(Deserialize)]
pub struct Edit {
    id: String,
    path: String,
    kind: String,
    text: String,
    deleted: bool,
    asset: Option<Asset>,
    #[serde(default)]
    encoding: Value,
}
#[derive(Deserialize)]
struct Asset {
    digest: String,
}

#[derive(Clone)]
struct Row {
    physical: String,
    version: disk::Version,
    rev: String,
    entry: Value,
}
impl Row {
    fn load(path: &str, id: &str, data: &[u8], m: &Metadata) -> Result<Self> {
        let rev = revision(path, m, data);
        let logical = if path.starts_with(".damai-trash/") {
            path.splitn(3, '/').nth(2).ok_or(STALE)?
        } else {
            path
        };
        let stamp = json!({"actor":"disk","n":1});
        let when = m.mtime() * 1000 + m.mtime_nsec() / 1000000;
        let is_note = disk::note(logical);
        let mut entry = json!({"id":id,"path":logical,"kind":if is_note {"note"} else {"asset"},"text":"",
            "deleted":logical!=path,"nameAt":stamp,"trashAt":stamp,"editedAt":stamp,
            "createdAt":when,"updatedAt":when,"revision":rev});
        if is_note {
            let raw = std::str::from_utf8(data).map_err(fail)?;
            if raw.contains('\0') {
                return Err("Binary text file".into());
            }
            let text = raw.strip_prefix('\u{feff}').unwrap_or(raw);
            let (endings, normal) = lines(text);
            entry["text"] = Value::String(normal);
            let first = endings.bytes().next().unwrap_or(b'0');
            entry["encoding"] =
                json!({"bom":raw!=text,"eol":match first {b'1'=>"crlf",b'2'=>"cr",_=>"lf"}});
            if endings.bytes().any(|c| c != first) {
                entry["encoding"]["endings"] = Value::String(endings)
            }
        } else {
            entry["asset"] = json!({"digest":hash(data),"size":data.len(),"type":mime_guess::from_path(logical).first_or_octet_stream().essence_str()});
        }
        Ok(Row {
            entry,
            rev,
            physical: path.to_owned(),
            version: disk::version(m),
        })
    }
}
fn lines(text: &str) -> (String, String) {
    let mut endings = String::new();
    let mut normal = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' || c == '\n' {
            endings.push(if c == '\n' {
                '0'
            } else if chars.next_if_eq(&'\n').is_some() {
                '1'
            } else {
                '2'
            });
            normal.push('\n');
        } else {
            normal.push(c)
        }
    }
    (endings, normal)
}
fn encode(text: &str, old: &Value) -> Result<Vec<u8>> {
    if text.contains(['\0', '\r']) || text.len() as u64 > disk::MAX_NOTE {
        return Err("Invalid or oversized Markdown".into());
    }
    let e = &old["encoding"];
    if text.starts_with('\u{feff}') && e["bom"] != true {
        return Err("Ambiguous leading byte order mark".into());
    }
    if !e.is_null()
        && (!e["bom"].is_boolean()
            || !matches!(e["eol"].as_str(), Some("lf" | "crlf" | "cr"))
            || (!e["endings"].is_null()
                && !e["endings"]
                    .as_str()
                    .is_some_and(|v| v.bytes().all(|b| matches!(b, b'0'..=b'2')))))
    {
        return Err("Invalid line encoding".into());
    }
    let mut data = Vec::with_capacity(text.len());
    if e["bom"] == true {
        data.extend_from_slice(b"\xef\xbb\xbf")
    }
    let mut endings = e["endings"].as_str().unwrap_or_default().bytes();
    let fallback = match e["eol"].as_str() {
        Some("crlf") => b'1',
        Some("cr") => b'2',
        _ => b'0',
    };
    for byte in text.bytes() {
        if byte == b'\n' {
            match endings.next().unwrap_or(fallback) {
                b'1' => data.extend_from_slice(b"\r\n"),
                b'2' => data.push(b'\r'),
                _ => data.push(b'\n'),
            }
        } else {
            data.push(byte)
        }
    }
    if data.len() as u64 > disk::MAX_NOTE {
        return Err("Note exceeds 8 MiB".into());
    }
    Ok(data)
}
fn uuid(seed: &str) -> String {
    let mut id = Uuid::parse_str(&hash(seed)[..32]).unwrap().into_bytes();
    id[6] = id[6] & 15 | 64;
    id[8] = id[8] & 63 | 128;
    Uuid::from_bytes(id).to_string()
}

pub struct Folder {
    identities: HashMap<String, String>,
    index: PathBuf,
    _lock: File,
    pub id: String,
    pub epoch: String,
    label: String,
    root: File,
    path: PathBuf,
    rows: HashMap<String, Arc<Row>>,
    folders: Vec<String>,
    skipped: usize,
    cursor: u64,
    dirty: Arc<AtomicBool>,
    scanned: Instant,
    _watcher: Option<RecommendedWatcher>,
    staged: HashMap<String, Vec<u8>>,
}
impl Folder {
    pub fn open(path: &Path, storage: &Path) -> Result<Self> {
        let path = path.canonicalize().map_err(fail)?;
        std::fs::create_dir_all(storage).map_err(fail)?;
        let storage = storage.canonicalize().map_err(fail)?;
        if path.starts_with(&storage) || storage.starts_with(&path) {
            return Err("Choose a vault separate from Damai’s application data.".into());
        }
        let root = disk::root(&path)?;
        let label = path
            .file_name()
            .ok_or("Select a vault folder")?
            .to_string_lossy()
            .to_string();
        let id = uuid(&format!(
            "{:?}:{}",
            inode(&root.metadata().map_err(fail)?),
            path.display()
        ));
        let local = storage.join(&id);
        std::fs::create_dir_all(&local).map_err(fail)?;
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(local.join("writer.lock"))
            .map_err(fail)?;
        lock.try_lock()
            .map_err(|_| "This vault is already open in Damai Desktop.")?;
        let index = local.join("identities.json");
        let identities = if index.try_exists().map_err(fail)? {
            serde_json::from_slice(&std::fs::read(&index).map_err(fail)?).map_err(fail)?
        } else {
            HashMap::new()
        };
        let dirty = Arc::new(AtomicBool::new(true));
        let flag = dirty.clone();
        let watcher = notify::recommended_watcher(move |_: notify::Result<notify::Event>| {
            flag.store(true, Ordering::Release)
        })
        .and_then(|mut w| {
            w.watch(&path, RecursiveMode::Recursive)?;
            Ok(w)
        })
        .ok();
        Ok(Self {
            identities,
            index,
            _lock: lock,
            id,
            label,
            root,
            path,
            epoch: Uuid::new_v4().to_string(),
            dirty,
            _watcher: watcher,
            scanned: Instant::now(),
            rows: HashMap::new(),
            folders: vec![],
            cursor: 0,
            skipped: 0,
            staged: HashMap::new(),
        })
    }
    pub fn mount(&self) -> Value {
        json!({"id":self.id,"label":self.label,"epoch":self.epoch})
    }
    fn check(&self) -> Result<()> {
        let current = self.path.symlink_metadata().map_err(fail)?;
        if inode(&current) != inode(&self.root.metadata().map_err(fail)?) {
            return Err("The selected folder moved. Reopen it to continue.".into());
        }
        Ok(())
    }
    pub fn changes(&mut self, after: u64, rescan: bool) -> Result<Value> {
        self.check()?;
        let reset = after == 0 || after != self.cursor;
        let mut page =
            json!({"reset":reset,"cursor":self.cursor,"skipped":self.skipped,"items":[]});
        let changed = self.dirty.swap(false, Ordering::AcqRel);
        if !reset
            && !rescan
            && !changed
            && self.scanned.elapsed()
                < Duration::from_secs(if self._watcher.is_some() { 15 } else { 2 })
        {
            return Ok(page);
        }
        let by_path: HashMap<_, _> = self
            .rows
            .iter()
            .map(|(id, r)| (r.physical.as_str(), id))
            .collect();
        let by_inode: HashMap<_, _> = self
            .rows
            .iter()
            .map(|(id, r)| ((r.version.0, r.version.1), id))
            .collect();
        let mut reserved = std::collections::HashSet::new();
        let assigned: std::collections::HashSet<_> = self.identities.values().collect();
        let mut scanned = Vec::new();
        let mut listing = disk::Listing::default();
        let mut next = HashMap::new();
        disk::walk(&self.root, "", &mut listing, &mut |path, file, m| {
            let stable = if let Some(rest) = path.strip_prefix(".damai-trash/") {
                let Some((id, name)) = rest.split_once('/') else {
                    return false;
                };
                if disk::physical(name, id, true).is_err() {
                    return false;
                }
                Some(id.to_owned())
            } else {
                by_inode.get(&inode(&m)).map(|id| (*id).clone())
            };
            if let Some(id) = &stable {
                reserved.insert(id.clone());
            }
            let id = stable
                .clone()
                .or_else(|| by_path.get(path).map(|v| (*v).clone()))
                .or_else(|| self.identities.get(path).cloned())
                .unwrap_or_else(|| {
                    if self.cursor == 0 {
                        uuid(&format!("{}\0{path}", self.id))
                    } else {
                        Uuid::new_v4().to_string()
                    }
                });
            let old = self.rows.get(&id);
            let row = match old {
                Some(r) if !rescan && r.physical == path && r.version == disk::version(&m) => {
                    r.clone()
                }
                _ => {
                    let Ok(data) = disk::bytes(file, &m) else {
                        return false;
                    };
                    let Ok(row) = Row::load(path, &id, &data, &m) else {
                        return false;
                    };
                    Arc::new(row)
                }
            };
            scanned.push((id, row, stable.is_some()));
            true
        })?;
        // A moved inode wins even when a new file now occupies its path.
        for (mut id, mut row, stable) in scanned {
            if next.contains_key(&id)
                || (!stable
                    && (reserved.contains(&id)
                        || (assigned.contains(&id)
                            && self.identities.get(&row.physical) != Some(&id))))
            {
                if row.physical.starts_with('.') {
                    listing.skipped += 1;
                    continue;
                }
                id = Uuid::new_v4().to_string();
                Arc::make_mut(&mut row).entry["id"] = id.clone().into();
            }
            next.insert(id, row);
        }
        // Store only exceptions to path-derived IDs, outside the vault.
        let mut ids = HashMap::new();
        for (id, row) in &next {
            if !row.physical.starts_with('.')
                && *id != uuid(&format!("{}\0{}", self.id, row.physical))
            {
                ids.insert(row.physical.clone(), id.clone());
            }
        }
        if ids != self.identities {
            crate::drafts::atomic_json(&self.index, &ids)?;
            self.identities = ids;
        }
        let mut items = Vec::new();
        for (id, row) in &next {
            if reset || self.rows.get(id).is_none_or(|r| r.rev != row.rev) {
                items.push(row.entry.clone())
            }
        }
        if !reset {
            for (id, row) in &self.rows {
                if !next.contains_key(id) {
                    let mut missing = row.entry.clone();
                    missing["deleted"] = true.into();
                    missing["revision"] = "missing".into();
                    items.push(missing)
                }
            }
        }
        listing.folders.sort();
        if reset || self.folders != listing.folders {
            self.folders = listing.folders;
            page["folders"] = json!(self.folders);
        }
        self.skipped = listing.skipped;
        self.rows = next;
        self.scanned = Instant::now();
        self.cursor += 1;
        page["cursor"] = self.cursor.into();
        page["skipped"] = self.skipped.into();
        page["items"] = Value::Array(items);
        Ok(page)
    }
    pub fn stage(&mut self, data: Vec<u8>) -> Result<String> {
        if data.len() as u64 > disk::MAX_ASSET
            || self.staged.values().map(Vec::len).sum::<usize>() + data.len()
                > 2 * disk::MAX_ASSET as usize
        {
            return Err("Attachment too large".into());
        }
        let digest = hash(&data);
        self.staged.insert(digest.clone(), data);
        Ok(digest)
    }
    pub fn blob(&self, digest: &str) -> Result<Vec<u8>> {
        self.check()?;
        for row in self
            .rows
            .values()
            .filter(|r| r.entry["asset"]["digest"] == digest)
        {
            if let Ok((data, _)) = disk::read(&self.root, &row.physical) {
                if hash(&data) == digest {
                    return Ok(data);
                }
            }
        }
        Err("Attachment changed or disappeared".into())
    }
    pub fn commit(&mut self, edit: Edit, expected: Option<String>) -> Result<Value> {
        self.check()?;
        let to = disk::physical(&edit.path, &edit.id, edit.deleted)?;
        let is_note = disk::note(&edit.path);
        if edit.kind != if is_note { "note" } else { "asset" } || is_note == edit.asset.is_some() {
            return Err("Keep the file type".into());
        }
        let prior = self.rows.get(&edit.id);
        if prior.map(|r| r.rev.as_str()) != expected.as_deref() {
            return Err(STALE.into());
        }
        self.dirty.store(true, Ordering::Release);
        let published = if let Some(old) = prior {
            let (bytes, m) = disk::read(&self.root, &old.physical)?;
            if revision(&old.physical, &m, &bytes) != old.rev {
                return Err(STALE.into());
            }
            if old.entry["kind"] != edit.kind
                || edit
                    .asset
                    .as_ref()
                    .is_some_and(|a| old.entry["asset"]["digest"] != a.digest)
            {
                return Err(STALE.into());
            }
            if old.physical != to {
                if old.entry["text"] != edit.text {
                    return Err(STALE.into());
                }
                disk::move_file(&self.root, &old.physical, &to, &old.rev)?;
                revision(&to, &m, &bytes)
            } else if is_note && old.entry["text"] != edit.text {
                if m.mode() & 0o200 == 0 || edit.deleted {
                    return Err("This note is read-only".into());
                }
                disk::publish(
                    &self.root,
                    &to,
                    &encode(&edit.text, &old.entry)?,
                    Some((&old.rev, m.mode())),
                )?
            } else {
                old.rev.clone()
            }
        } else {
            if edit.deleted {
                return Err(STALE.into());
            }
            if let Some(asset) = edit.asset {
                let data = match self.staged.remove(&asset.digest) {
                    Some(data) => data,
                    None => self.blob(&asset.digest)?,
                };
                disk::publish(&self.root, &to, &data, None)?
            } else {
                disk::publish(
                    &self.root,
                    &to,
                    &encode(&edit.text, &json!({"encoding":edit.encoding}))?,
                    None,
                )?
            }
        };
        let (bytes, m) = disk::read(&self.root, &to)?;
        // Do not acknowledge an intervening external save as our checkpoint.
        if revision(&to, &m, &bytes) != published {
            return Err(STALE.into());
        }
        let row = Row::load(&to, &edit.id, &bytes, &m)?;
        if prior.is_none_or(|p| p.physical != to) {
            let mut ids = self.identities.clone();
            if let Some(old) = prior {
                ids.remove(&old.physical);
            }
            if !edit.deleted {
                ids.insert(to, edit.id.clone());
            }
            crate::drafts::atomic_json(&self.index, &ids)?;
            self.identities = ids;
        }
        let result = row.entry.clone();
        self.rows.insert(edit.id, Arc::new(row));
        Ok(result)
    }
}
