// Descend from an open directory handle. No webview command accepts a host
// path, follows a symlink, or opens a note in place for truncation.
use rustix::fs::{self, AtFlags, Dir, FileType, Mode, OFlags, RenameFlags};
use rustix::io::Errno;
use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata},
    io::{Read, Write},
    os::unix::fs::MetadataExt,
    path::Path,
};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, String>;
pub const STALE: &str = "stale";
pub const MAX_NOTE: u64 = 8 << 20;
pub const MAX_ASSET: u64 = 128 << 20;
pub fn fail(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes.as_ref()))
}
pub fn note(path: &str) -> bool {
    matches!(
        path.rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "markdown" | "txt")
    )
}
pub fn valid(path: &str) -> bool {
    !path.as_bytes().get(1).is_some_and(|c| *c == b':')
        && !path.contains(['\\', '\0'])
        && !path.chars().any(char::is_control)
        && path.split('/').all(|p| {
            !p.trim().is_empty()
                && !p.starts_with('.')
                && !p.ends_with(['.', ' '])
                && !matches!(
                    p.to_ascii_lowercase().as_str(),
                    "node_modules" | "__pycache__"
                )
        })
}
pub fn physical(path: &str, id: &str, deleted: bool) -> Result<String> {
    if !valid(path) || Uuid::parse_str(id).map(|u| u.to_string()).as_deref() != Ok(id) {
        return Err("Invalid filename or id".into());
    }
    Ok(if deleted {
        format!(".damai-trash/{id}/{path}")
    } else {
        path.to_owned()
    })
}
pub fn inode(m: &Metadata) -> (u64, u64) {
    (m.dev(), m.ino())
}
pub type Version = (u64, u64, u64, i64, i64, i64, i64);
pub fn version(m: &Metadata) -> Version {
    (
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec(),
    )
}
pub fn revision(path: &str, m: &Metadata, bytes: &[u8]) -> String {
    hash(format!("{path}\0{}:{}\0{}", m.dev(), m.ino(), hash(bytes)))
}
const DIR: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);
fn error(e: Errno) -> String {
    if matches!(e, Errno::EXIST | Errno::NOENT | Errno::LOOP | Errno::NOTDIR) {
        STALE.to_owned()
    } else {
        fail(e)
    }
}
pub fn root(path: &Path) -> Result<File> {
    fs::open(path, DIR, Mode::empty())
        .map(File::from)
        .map_err(error)
}
fn parent<'a>(root: &File, path: &'a str, create: bool) -> Result<(File, &'a str)> {
    let mut dir = root.try_clone().map_err(fail)?;
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        if part.is_empty() || part == "." || part == ".." {
            return Err("Invalid path".into());
        }
        if parts.peek().is_none() {
            return Ok((dir, part));
        }
        if create {
            match fs::mkdirat(&dir, part, Mode::from_raw_mode(0o755)) {
                Ok(()) | Err(Errno::EXIST) => {}
                Err(e) => return Err(error(e)),
            }
        }
        dir = fs::openat(&dir, part, DIR, Mode::empty())
            .map_err(error)?
            .into();
    }
    Err("Invalid path".into())
}
fn open(dir: &File, name: &str, limit: u64) -> Result<(File, Metadata)> {
    let f: File = fs::openat(
        dir,
        name,
        OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK,
        Mode::empty(),
    )
    .map_err(error)?
    .into();
    let m = f.metadata().map_err(fail)?;
    if !m.is_file() || m.nlink() != 1 || m.len() > limit {
        return Err(STALE.into());
    }
    Ok((f, m))
}
pub fn bytes(f: File, m: &Metadata) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    (&f).take(m.len() + 1)
        .read_to_end(&mut data)
        .map_err(fail)?;
    if data.len() as u64 != m.len() || version(&f.metadata().map_err(fail)?) != version(m) {
        return Err(STALE.into());
    }
    Ok(data)
}
pub fn read(dir: &File, path: &str) -> Result<(Vec<u8>, Metadata)> {
    let (dir, name) = parent(dir, path, false)?;
    let (f, m) = open(&dir, name, if note(path) { MAX_NOTE } else { MAX_ASSET })?;
    Ok((bytes(f, &m)?, m))
}

#[derive(Default)]
pub struct Listing {
    pub folders: Vec<String>,
    pub skipped: usize,
}
pub fn walk(
    dir: &File,
    prefix: &str,
    listing: &mut Listing,
    visit: &mut impl FnMut(&str, File, Metadata) -> bool,
) -> Result<()> {
    let mut items = Dir::read_from(dir)
        .map_err(fail)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(fail)?;
    // Reserve original identities in Trash before visiting reused live paths.
    if prefix.is_empty() {
        items.sort_by_key(|e| e.file_name().to_bytes() != b".damai-trash");
    }
    for item in items {
        let Ok(name) = item.file_name().to_str() else {
            listing.skipped += 1;
            continue;
        };
        let full = format!("{prefix}{name}");
        let trash = full == ".damai-trash";
        if !trash && !valid(name) {
            continue;
        }
        let kind = item.file_type();
        if kind == FileType::Directory {
            if prefix == ".damai-trash/" && Uuid::parse_str(name).is_err() {
                continue;
            }
            if !full.starts_with('.') {
                listing.folders.push(full.clone())
            }
            if prefix.matches('/').count() >= 128 {
                listing.skipped += 1;
                continue;
            }
            let Ok(sub) = fs::openat(dir, name, DIR, Mode::empty()) else {
                listing.skipped += 1;
                continue;
            };
            walk(&sub.into(), &format!("{full}/"), listing, visit)?;
        } else if !trash && kind == FileType::RegularFile {
            let Ok((file, m)) = open(dir, name, if note(name) { MAX_NOTE } else { MAX_ASSET })
            else {
                listing.skipped += 1;
                continue;
            };
            if !visit(&full, file, m) {
                listing.skipped += 1
            }
        }
    }
    Ok(())
}

pub fn move_file(root: &File, from: &str, to: &str, expected: &str) -> Result<()> {
    let (source, a) = parent(root, from, false)?;
    let (target, b) = parent(root, to, true)?;
    fs::renameat_with(&source, a, &target, b, RenameFlags::NOREPLACE).map_err(error)?;
    // An outside writer may have replaced the source since our last read.
    if !read(&target, b).is_ok_and(|(data, m)| revision(from, &m, &data) == expected) {
        fs::renameat_with(&target, b, &source, a, RenameFlags::NOREPLACE)
            .map_err(|_| format!("A move raced another writer. Inspect {from} and {to}."))?;
        return Err(STALE.into());
    }
    Ok(())
}

pub fn publish(root: &File, path: &str, data: &[u8], prior: Option<(&str, u32)>) -> Result<String> {
    let (dir, name) = parent(root, path, true)?;
    let tmp = format!(".damai-{}.tmp", Uuid::new_v4());
    let mut file: File = fs::openat(
        &dir,
        tmp.as_str(),
        OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC,
        Mode::from_raw_mode(0o600),
    )
    .map_err(error)?
    .into();
    let cleanup = || fs::unlinkat(&dir, tmp.as_str(), AtFlags::empty());
    let mut write = || -> Result<()> {
        file.write_all(data).map_err(fail)?;
        if let Some((_, mode)) = prior {
            fs::fchmod(&file, Mode::from_raw_mode((mode & 0o777) as _)).map_err(fail)?;
        }
        file.sync_all().map_err(fail)?;
        let flags = if prior.is_some() {
            RenameFlags::EXCHANGE
        } else {
            RenameFlags::NOREPLACE
        };
        fs::renameat_with(&dir, tmp.as_str(), &dir, name, flags).map_err(error)
    };
    if let Err(e) = write() {
        let _ = cleanup();
        return Err(e);
    }
    if let Some((expected, _)) = prior {
        let original = read(&dir, &tmp);
        if !original.is_ok_and(|(old, m)| revision(path, &m, &old) == expected) {
            // Roll back only while the visible file is still our staged file.
            if !read(&dir, name).is_ok_and(|(now, m)| {
                file.metadata().is_ok_and(|fm| inode(&m) == inode(&fm)) && now == data
            }) || fs::renameat_with(&dir, tmp.as_str(), &dir, name, RenameFlags::EXCHANGE)
                .is_err()
            {
                return Err(format!(
                    "Concurrent edits. Compare {name} and {tmp} before continuing."
                ));
            }
            // Never unlink an unexpected file displaced during rollback.
            if read(&dir, &tmp).is_ok_and(|(now, m)| {
                file.metadata().is_ok_and(|fm| inode(&m) == inode(&fm)) && now == data
            }) {
                let _ = cleanup();
            }
            return Err(STALE.into());
        }
        cleanup().map_err(fail)?;
    }
    let _ = dir.sync_all();
    Ok(revision(path, &file.metadata().map_err(fail)?, data))
}
