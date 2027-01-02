use crate::disk::{fail, Result};
use serde_json::Value;
use std::path::Path;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::PathBuf,
};
use uuid::Uuid;
pub fn atomic_json(path: &Path, value: &impl serde::Serialize) -> Result<()> {
    let dir = path.parent().ok_or("Missing app directory")?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
        .map_err(fail)?;
    let temp = dir.join(format!("{}.tmp", Uuid::new_v4()));
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)
        .map_err(fail)?;
    let result = (|| {
        out.write_all(&serde_json::to_vec(value).map_err(fail)?)
            .map_err(fail)?;
        out.sync_all().map_err(fail)?;
        fs::rename(&temp, path).map_err(fail)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

pub struct Drafts(pub PathBuf);
impl Drafts {
    fn file(&self, actor: &str, id: &str) -> Result<PathBuf> {
        let actor = Uuid::parse_str(actor).map_err(fail)?;
        let id = Uuid::parse_str(id).map_err(fail)?;
        Ok(self.0.join(format!("{actor}-{id}.json")))
    }
    pub fn all(&self) -> Result<Vec<Value>> {
        let mut drafts = vec![];
        if !self.0.try_exists().map_err(fail)? {
            return Ok(drafts);
        }
        for file in fs::read_dir(&self.0).map_err(fail)? {
            let file = file.map_err(fail)?;
            if file.file_type().map_err(fail)?.is_file()
                && file.path().extension().is_some_and(|x| x == "json")
            {
                drafts.push(
                    serde_json::from_slice(&fs::read(file.path()).map_err(fail)?).map_err(fail)?,
                )
            }
        }
        Ok(drafts)
    }
    pub fn get(&self, actor: &str, id: &str) -> Result<Value> {
        let file = self.file(actor, id)?;
        if !file.try_exists().map_err(fail)? {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&fs::read(file).map_err(fail)?).map_err(fail)
    }
    pub fn update(&self, draft: Value, retire: bool) -> Result<()> {
        let actor = draft["actor"].as_str().ok_or("Invalid writer")?;
        let id = draft["id"].as_str().ok_or("Invalid draft")?;
        let path = self.file(actor, id)?;
        let saved = self.get(actor, id)?;
        let order = |d: &Value| d["order"].as_u64().unwrap_or_default();
        if retire {
            if !saved.is_null()
                && (saved["token"] == draft["token"] || order(&saved) < order(&draft))
            {
                fs::remove_file(path).map_err(fail)?;
            }
        } else if saved.is_null() || order(&saved) <= order(&draft) {
            atomic_json(&path, &draft)?;
        }
        Ok(())
    }
}
