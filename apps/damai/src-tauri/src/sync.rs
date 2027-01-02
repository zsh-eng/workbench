// Optional native document codec. The caller owns persistence and transport.
// A peer update is merged *after* local editing against the supplied base.
use crate::disk::{fail, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use loro::{ExportMode, LoroDoc};
use serde_json::{json, Value};
pub fn reconcile(
    base: Option<String>,
    local: Option<String>,
    peer: Option<String>,
) -> Result<Value> {
    let doc = LoroDoc::new();
    let import = |encoded: String| -> Result<()> {
        let bytes = STANDARD.decode(encoded).map_err(fail)?;
        let status = doc.import(&bytes).map_err(fail)?;
        if status.pending.is_some() {
            return Err("Missing predecessor updates".into());
        }
        Ok(())
    };
    if let Some(snapshot) = base {
        import(snapshot)?
    }
    let text = doc.get_text("markdown");
    let version = doc.oplog_vv();
    if let Some(value) = local {
        text.update(&value, Default::default())
            .map_err(|_| "Could not reconcile Markdown")?;
        doc.commit();
    }
    let updates = STANDARD.encode(doc.export(ExportMode::updates(&version)).map_err(fail)?);
    if let Some(remote) = peer {
        import(remote)?
    }
    let snapshot = STANDARD.encode(doc.export(ExportMode::Snapshot).map_err(fail)?);
    Ok(json!({"text":text.to_string(),"snapshot":snapshot,"updates":updates}))
}
