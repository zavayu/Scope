use serde_json::{Value as J, json};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::Path,
    process::{ChildStdin, Command, Stdio},
    sync::{Arc, Condvar, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
pub type Controller = Arc<(Mutex<Session>, Condvar)>;

pub struct Session {
    pub state: J,
    events: Vec<J>,
    pub revision: u64,
    pipe: Option<ChildStdin>,
    preview: Option<J>,
    pending: bool,
}
fn reset() -> J {
    json!({"version":1,"protocol":1,"id":Uuid::new_v4().simple().to_string(),"utc":SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64(),
        "state":"starting","memory":{"rss":0,"vram":null},"output":"","input":[],"settings":null,"model":null,"gpu":null,"load":null,"error":null,"elapsed":0,"active":0})
}
impl Session {
    pub fn new() -> Controller {
        Arc::new((
            Mutex::new(Self {
                state: reset(),
                events: vec![],
                revision: 0,
                pipe: None,
                preview: None,
                pending: false,
            }),
            Condvar::new(),
        ))
    }
    pub fn view(&self, id: &str, offset: usize) -> J {
        let mut v = self.state.clone();
        let start = if v["id"] == id && offset <= self.events.len() {
            offset
        } else {
            0
        };
        if start > 0 {
            v["input"] = J::Null;
            v["model"] = J::Null;
        }
        v["events"] = J::Array(self.events[start..].to_vec());
        v["offset"] = json!(start);
        v
    }
    fn merge(&mut self, mut frame: J) {
        if let Some(p) = frame.get_mut("preview") {
            self.preview = Some(p.take());
            return;
        }
        if let Some(e) = frame.as_object_mut().unwrap().remove("event") {
            self.events.push(e)
        }
        self.state
            .as_object_mut()
            .unwrap()
            .append(frame.as_object_mut().unwrap());
        self.revision += 1;
    }
    fn dispatch(&mut self, mut cmd: J) -> Result<bool> {
        if self.pipe.is_none() {
            return Err("Worker unavailable. Wait for recovery before reloading.".into());
        }
        let state = self.state["state"].as_str().unwrap_or_default();
        if cmd["id"] != self.state["id"] {
            return Err("Session changed. Try again.".into());
        }
        let action = cmd["cmd"].as_str().unwrap_or_default().to_owned();
        let busy = matches!(
            state,
            "starting" | "loading" | "unloading" | "running" | "paused" | "stopping"
        );
        let preview = action == "preview";
        match action.as_str() {
            "load" | "unload" | "run" | "restart" if !busy => {
                let run = matches!(action.as_str(), "run" | "restart");
                if run && self.state["model"].is_null() {
                    return Err("Load a model first".into());
                }
                if action == "restart" {
                    cmd["settings"] = self.state["settings"].clone();
                    cmd["cmd"] = json!("run");
                }
                if run && !cmd["settings"].is_object() {
                    return Err("Missing settings".into());
                }
                let mut next = reset();
                for k in ["model", "gpu", "load", "memory", "workerPid"] {
                    next[k] = self.state[k].take();
                }
                next["state"] = json!(match action.as_str() {
                    "load" => "loading",
                    "unload" => "unloading",
                    _ => "running",
                });
                if run {
                    next["settings"] = cmd["settings"].clone();
                }
                self.state = next;
                self.events.clear();
            }
            "pause" if state == "running" => {}
            "stop" if matches!(state, "paused" | "running") => {
                self.state["state"] = json!("stopping")
            }
            "continue" | "token" | "layer" | "operation" if state == "paused" => {
                if matches!(action.as_str(), "layer" | "operation")
                    && self.state["model"]["capabilities"]["layers"] == false
                {
                    return Err("This model supports token stepping only".into());
                }
                if action == "operation" && !self.state["settings"]["opLayer"].is_number() {
                    return Err("Choose a block for operation capture".into());
                }
                if matches!(action.as_str(), "layer" | "operation")
                    && self.state["settings"]["mode"] != "Debug"
                {
                    return Err("Use Debug to step layers".into());
                }
                self.state["state"] = json!("running");
            }
            "preview" if matches!(state, "paused" | "completed" | "cancelled") => {
                self.preview = None;
            }
            _ => return Err("Command unavailable in this state".into()),
        }
        let pipe = self.pipe.as_mut().ok_or("Worker unavailable")?;
        writeln!(pipe, "{cmd}")?;
        pipe.flush()?;
        if !preview {
            self.revision += 1;
        }
        Ok(preview)
    }
}
pub fn send(core: &Controller, cmd: J) -> Result<J> {
    let (lock, cv) = &**core;
    let mut s = lock.lock().unwrap();
    if s.pending {
        return Err("Preview in progress".into());
    }
    let preview = s.dispatch(cmd)?;
    cv.notify_all();
    if preview {
        s.pending = true;
        let (mut s, _) = cv
            .wait_timeout_while(s, Duration::from_secs(4), |s| {
                s.preview.is_none() && s.pipe.is_some()
            })
            .unwrap();
        s.pending = false;
        return s.preview.take().ok_or_else(|| "Preview unavailable".into());
    }
    Ok(json!({}))
}
pub fn supervise(core: Controller, dir: &Path) {
    let dir = dir.to_owned();
    thread::spawn(move || {
        let (lock, cv) = &*core;
        loop {
            let child = Command::new(dir.join("scope-worker.exe"))
                .current_dir(&dir)
                .creation_flags(0x08000000)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn();
            let Ok(mut child) = child else {
                lock.lock().unwrap().merge(json!({"state":"failed","error":"Missing scope-worker.exe. Rebuild the worker."}));
                cv.notify_all();
                return;
            };
            let mut ready = false;
            for line in BufReader::new(child.stdout.take().unwrap())
                .lines()
                .map_while(std::result::Result::ok)
            {
                let Ok(mut frame) = serde_json::from_str::<J>(&line) else {
                    continue;
                };
                let mut s = lock.lock().unwrap();
                if !ready {
                    if frame["protocol"] != 1 {
                        break;
                    }
                    ready = true;
                    s.pipe = child.stdin.take();
                    frame["workerPid"] = json!(child.id());
                    if s.state["state"] == "failed" {
                        frame["state"] = json!("failed");
                    }
                }
                s.merge(frame);
                cv.notify_all();
            }
            let _ = child.kill();
            let status = child.wait();
            let mut s = lock.lock().unwrap();
            s.pipe = None;
            s.merge(json!({"state":"failed","error":format!("Inference worker exited ({status:?}). Captured events retained. Reload the model."),"workerPid":null}));
            // Preserve the trace's model identity for export; disallow further inference until reloaded.
            s.state["lostModel"] = s.state["model"].take();
            cv.notify_all();
            drop(s);
            if !ready {
                return;
            }
            thread::sleep(Duration::from_millis(200));
        }
    });
}
