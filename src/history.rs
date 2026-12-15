use crate::session::Result;
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use rusqlite::{Connection, params};
use serde_json::{Value as J, json};
use std::{io::Read, path::Path};
pub fn store(path: &Path, cmd: &J, trace: Option<J>) -> Result<J> {
    let db = Connection::open(path)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,stamp REAL,summary TEXT,trace BLOB)",
    )?;
    let id = cmd["key"].as_str().unwrap_or("");
    match cmd["cmd"].as_str() {
        Some("record") => {
            let mut v = trace.unwrap();
            if v["events"].as_array().is_none_or(|a| a.is_empty()) {
                return Err("No capture to save".into());
            }
            if v["model"].is_null() {
                v["model"] = v["lostModel"].take();
            }
            let mut buf = GzEncoder::new(Vec::new(), Compression::fast());
            serde_json::to_writer(&mut buf, &v)?;
            let summary = json!({"id":v["id"],"utc":v["utc"],"model":v["model"]["name"],"backend":v["model"]["backend"],"mode":v["settings"]["mode"],"prompt":v["settings"]["prompt"],"state":v["state"],"active":v["active"]});
            db.execute(
                "INSERT OR REPLACE INTO runs VALUES(?,?,?,?)",
                params![
                    v["id"].as_str(),
                    v["utc"].as_f64(),
                    summary.to_string(),
                    buf.finish()?
                ],
            )?;
        }
        Some("forget") => {
            db.execute("DELETE FROM runs WHERE id=?", [id])?;
        }
        Some("recall") => {
            let b: Vec<u8> =
                db.query_row("SELECT trace FROM runs WHERE id=?", [id], |r| r.get(0))?;
            return Ok(serde_json::from_reader(
                GzDecoder::new(&b[..]).take(64 << 20),
            )?);
        }
        _ => (),
    }
    let mut stmt = db.prepare("SELECT summary FROM runs ORDER BY stamp DESC")?;
    let mut runs = Vec::<J>::new();
    for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
        runs.push(serde_json::from_str(&row?)?)
    }
    Ok(json!({"runs":runs}))
}
