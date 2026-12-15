#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod history;
mod session;
use serde_json::{Value as J, json};
use session::{Controller, Result};
use std::{
    env, fs,
    io::{Read, Write},
    path::PathBuf,
    sync::Arc,
    thread,
    time::Duration,
};
use tiny_http::{Header, Method, Request, Response, Server};

struct Host {
    core: Controller,
    dir: PathBuf,
    db: PathBuf,
    host: String,
    files: Vec<PathBuf>,
}
fn header<'a>(r: &'a Request, k: &'static str) -> &'a str {
    r.headers()
        .iter()
        .find(|h| h.field.equiv(k))
        .map(|h| h.value.as_str())
        .unwrap_or("")
}
fn respond(r: Request, code: u16, mime: &str, data: Vec<u8>) {
    let mut res = Response::from_data(data).with_status_code(code);
    for (k, v) in [
        ("Content-Type", mime),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        (
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'",
        ),
    ] {
        res.add_header(Header::from_bytes(k, v).unwrap());
    }
    let _ = r.respond(res);
}
fn reply(r: Request, v: J) {
    respond(r, 200, "application/json", v.to_string().into_bytes())
}
impl Host {
    fn stream(&self, r: Request) -> Result<()> {
        let mut out = r.into_writer();
        write!(
            out,
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        )?;
        let mut id = String::new();
        let (mut rev, mut offset) = (u64::MAX, 0);
        let (lock, cv) = &*self.core;
        loop {
            let (session, _) = cv
                .wait_timeout_while(lock.lock().unwrap(), Duration::from_secs(5), |s| {
                    s.revision == rev
                })
                .unwrap();
            if session.revision == rev {
                drop(session);
                write!(out, ": keepalive\n\n")?;
            } else {
                let mut v = session.view(&id, offset);
                rev = session.revision;
                drop(session);
                id = v["id"].as_str().unwrap().to_owned();
                offset =
                    v["offset"].as_u64().unwrap() as usize + v["events"].as_array().unwrap().len();

                if v["offset"] == 0 {
                    v["files"] = json!(self.files);
                }
                write!(out, "data: {v}\n\n")?;
            }
            out.flush()?;
            thread::sleep(Duration::from_millis(35));
        }
    }
    fn command(&self, request: &mut Request) -> Result<J> {
        let mut body = Vec::new();
        request.as_reader().take(65537).read_to_end(&mut body)?;
        if body.len() > 65536 {
            return Err("Request exceeds 64 KiB".into());
        }
        let cmd: J = serde_json::from_slice(&body)?;
        match cmd["cmd"].as_str() {
            Some("browse") => {
                Ok(json!({"path":rfd::FileDialog::new().add_filter("GGUF",&["gguf"]).pick_file()}))
            }
            Some("history" | "recall" | "forget") => history::store(&self.db, &cmd, None),
            Some("record") => {
                let snapshot = self.core.0.lock().unwrap().view("", 0);
                if snapshot["id"] != cmd["id"] {
                    return Err("Session changed".into());
                }
                history::store(&self.db, &cmd, Some(snapshot))
            }
            _ => session::send(&self.core, cmd),
        }
    }
    fn handle(&self, mut r: Request) {
        if header(&r, "Host") != self.host {
            return respond(r, 403, "text/plain", vec![]);
        }
        let url = r.url().to_string();
        let route = url.split('?').next().unwrap();
        if r.method() == &Method::Post {
            if route != "/command"
                || header(&r, "Origin") != format!("http://{}", self.host)
                || header(&r, "Content-Type") != "application/json"
            {
                return respond(r, 403, "text/plain", vec![]);
            }
            let result = self
                .command(&mut r)
                .unwrap_or_else(|e| json!({"error":e.to_string()}));
            return reply(r, result);
        }
        match route {
            "/health" => reply(r, json!({"service":"scope","version":2})),
            "/events" => {
                let _ = self.stream(r);
            }
            "/state" => {
                let mut v = self.core.0.lock().unwrap().view("", 0);
                v["files"] = json!(self.files);
                reply(r, v)
            }
            "/favicon.ico" => respond(
                r,
                200,
                "image/x-icon",
                include_bytes!("../assets/favicon.ico").to_vec(),
            ),
            "/scope.svg" => respond(
                r,
                200,
                "image/svg+xml",
                include_bytes!("../assets/scope.svg").to_vec(),
            ),
            "/" | "/index.html" | "/ui.js" | "/workspace.js" | "/workspace.css" | "/style.css" => {
                let f = if route == "/" {
                    "index.html"
                } else {
                    &route[1..]
                };
                let mime = if f.ends_with(".css") {
                    "text/css"
                } else if f.ends_with(".js") {
                    "text/javascript"
                } else {
                    "text/html"
                };
                match fs::read(self.dir.join(f)) {
                    Ok(bytes) => respond(r, 200, mime, bytes),
                    Err(_) => respond(
                        r,
                        404,
                        "text/plain",
                        b"Build the UI with python tools/build.py --only ui".to_vec(),
                    ),
                }
            }
            _ => respond(r, 404, "text/plain", vec![]),
        }
    }
}
fn main() -> Result<()> {
    let dir = env::current_exe()?.parent().unwrap().to_owned();
    let test = env::args().any(|a| a == "--test");
    let headless = env::args().any(|a| a == "--server");
    let host = format!("127.0.0.1:{}", if test { 8771 } else { 8770 });
    let url = format!("http://{host}");
    let server = match Server::http(&host) {
        Ok(server) => server,
        Err(err) if !test => {
            if let Ok(mut peer) = std::net::TcpStream::connect(&host) {
                peer.set_read_timeout(Some(Duration::from_secs(2)))?;
                write!(
                    peer,
                    "GET /health HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
                )?;
                let mut response = String::new();
                let _ = peer.take(2048).read_to_string(&mut response);
                if response.contains(r#""service":"scope","version":2"#) {
                    if !headless {
                        // Reuse the running session, including when launched in server mode.
                        std::process::Command::new("explorer.exe")
                            .arg(url)
                            .spawn()?;
                    }
                    return Ok(());
                }
            }
            if !headless {
                rfd::MessageDialog::new()
                    .set_title("Scope could not start")
                    .set_description(format!("Cannot listen on {host}. {err}"))
                    .show();
            }
            return Err(err);
        }
        Err(err) => return Err(err),
    };
    let home = if test {
        dir.join(".test")
    } else {
        PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Scope")
    };
    fs::create_dir_all(&home)?;
    let core = session::Session::new();
    let mut files = vec![];
    for base in [dir.clone(), dir.parent().unwrap_or(&dir).to_owned()] {
        if let Ok(entries) = fs::read_dir(base.join("models")) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("gguf"))
                {
                    files.push(p);
                }
            }
        }
    }
    let host = Arc::new(Host {
        core: core.clone(),
        db: home.join("history.sqlite"),
        dir: dir.clone(),
        host,
        files,
    });
    session::supervise(core, &dir);
    println!("Scope {url}");
    let serve = move || {
        for r in server.incoming_requests() {
            let h = host.clone();
            thread::spawn(move || h.handle(r));
        }
    };
    if headless {
        serve();
        return Ok(());
    }
    thread::spawn(serve);
    desktop(url, home)
}
fn desktop(url: String, home: PathBuf) -> Result<()> {
    use tao::{
        dpi::{LogicalSize, PhysicalSize},
        event::{Event, WindowEvent},
        event_loop::{ControlFlow, EventLoop},
        platform::windows::{IconExtWindows, WindowBuilderExtWindows},
        window::{Icon, WindowBuilder},
    };
    let el = EventLoop::new();
    let win = WindowBuilder::new()
        .with_window_icon(Some(Icon::from_resource(
            1,
            Some(PhysicalSize::new(16, 16)),
        )?))
        .with_taskbar_icon(Some(Icon::from_resource(
            1,
            Some(PhysicalSize::new(48, 48)),
        )?))
        .with_title("Scope  •  Inference debugger")
        .with_inner_size(LogicalSize::new(1440., 900.))
        .with_min_inner_size(LogicalSize::new(1090., 720.))
        .build(&el)?;
    let mut context = wry::WebContext::new(Some(home.join("webview")));
    let origin = format!("{url}/");
    let _view = wry::WebViewBuilder::new_with_web_context(&mut context)
        .with_url(url)
        .with_navigation_handler(move |target| target.starts_with(&origin))
        .build(&win)?;
    el.run(move |event, _, control| {
        *control = ControlFlow::Wait;
        if let Event::WindowEvent {
            event: WindowEvent::CloseRequested,
            ..
        } = event
        {
            *control = ControlFlow::Exit
        }
    })
}
