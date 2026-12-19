//! Google sign-in through the person's own browser.
//!
//! 1. The program starts a tiny one-time listener on this computer only
//!    (127.0.0.1, a free port) and makes up a random "state" code.
//! 2. It opens `SITE/desktop-sign-in?port=…&state=…` in the default browser.
//!    That page signs in with Google the normal way.
//! 3. The page sends the browser to `http://127.0.0.1:port/callback` with the
//!    state code and Google's sign-in tokens. The listener checks the state
//!    code matches, so no other page can slip in its own sign-in.
//! 4. The tokens go back to the app in the window, which signs in to Firebase
//!    with them. Google's tokens expire within an hour and are used at once.
//!
//! This is the standard way for installed programs to use Google sign-in
//! (RFC 8252, "OAuth 2.0 for Native Apps").

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::SITE;

/// How long the program waits for the person to finish in the browser.
const WAIT: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GoogleTokens {
    pub id_token: String,
    pub access_token: Option<String>,
}

#[tauri::command]
pub async fn google_sign_in(app: AppHandle) -> Result<GoogleTokens, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let state = random_state()?;

    let url = format!("{SITE}/desktop-sign-in?port={port}&state={state}");
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("Couldn't open your browser: {e}"))?;

    let result = tauri::async_runtime::spawn_blocking(move || wait_for_callback(listener, &state))
        .await
        .map_err(|e| e.to_string())?;

    // Bring the program back in front of the browser either way.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    result
}

fn random_state() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// What one request to the listener amounts to.
#[derive(Debug, PartialEq)]
enum Callback {
    /// Not ours (a favicon request, a wrong path, a wrong state code): ignore it and keep waiting.
    Ignore,
    /// The person cancelled or the page hit an error.
    Failed(String),
    Tokens(GoogleTokens),
}

fn wait_for_callback(listener: TcpListener, state: &str) -> Result<GoogleTokens, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(done) = handle(stream, state) {
                    return done;
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("timeout".into())
}

/// Answers one request. Returns `Some` when sign-in has finished, one way or the other.
fn handle(mut stream: TcpStream, state: &str) -> Option<Result<GoogleTokens, String>> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let request_line = read_request_line(&mut stream)?;
    match parse_callback(&request_line, state) {
        Callback::Ignore => {
            respond(&mut stream, "404 Not Found", "Nothing here.");
            None
        }
        Callback::Failed(reason) => {
            respond(&mut stream, "200 OK", "Sign-in was cancelled. You can close this tab and go back to the program.");
            Some(Err(reason))
        }
        Callback::Tokens(tokens) => {
            respond(&mut stream, "200 OK", "You're signed in. You can close this tab and go back to the program.");
            Some(Ok(tokens))
        }
    }
}

/// Reads up to the end of the first line ("GET /callback?… HTTP/1.1").
fn read_request_line(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        if let Some(end) = buf.windows(2).position(|w| w == b"\r\n") {
            return String::from_utf8(buf[..end].to_vec()).ok();
        }
        // Google's tokens make the line a few kilobytes; anything far longer isn't ours.
        if buf.len() > 64 * 1024 {
            return None;
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return None,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    }
}

fn parse_callback(request_line: &str, state: &str) -> Callback {
    let mut parts = request_line.split(' ');
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Callback::Ignore;
    };
    let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Callback::Ignore;
    };
    if url.path() != "/callback" {
        return Callback::Ignore;
    }
    let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
    if query.get("state").map(String::as_str) != Some(state) {
        return Callback::Ignore;
    }
    if let Some(error) = query.get("error") {
        return Callback::Failed(error.clone());
    }
    match query.get("id_token").filter(|t| !t.is_empty()) {
        Some(id_token) => Callback::Tokens(GoogleTokens {
            id_token: id_token.clone(),
            access_token: query.get("access_token").filter(|t| !t.is_empty()).cloned(),
        }),
        None => Callback::Failed("no-token".into()),
    }
}

fn respond(stream: &mut TcpStream, status: &str, message: &str) {
    // Same cream and ink as the app (design/tokens.css), with Luna from the live site.
    let body = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Small Business Management</title>\
         <style>body{{font-family:'EB Garamond',Garamond,Georgia,serif;display:grid;place-items:center;align-content:center;gap:12px;\
         min-height:90vh;margin:0;color:#3a3532;background:#f9f9f7}}\
         img{{width:72px;height:72px;padding:10px;border-radius:50%;background:#efe6dd}}\
         p{{font-size:1.35rem;max-width:26rem;text-align:center;line-height:1.4;margin:0}}</style></head>\
         <body><img src=\"{SITE}/luna.svg\" alt=\"\"><p>{message}</p></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATE: &str = "abc123";

    #[test]
    fn accepts_tokens_with_the_right_state() {
        let line = "GET /callback?state=abc123&id_token=ID.TOKEN&access_token=ya29.x%2By HTTP/1.1";
        assert_eq!(
            parse_callback(line, STATE),
            Callback::Tokens(GoogleTokens { id_token: "ID.TOKEN".into(), access_token: Some("ya29.x+y".into()) })
        );
    }

    #[test]
    fn access_token_is_optional() {
        let line = "GET /callback?state=abc123&id_token=ID&access_token= HTTP/1.1";
        assert_eq!(parse_callback(line, STATE), Callback::Tokens(GoogleTokens { id_token: "ID".into(), access_token: None }));
    }

    #[test]
    fn ignores_a_wrong_or_missing_state() {
        assert_eq!(parse_callback("GET /callback?state=nope&id_token=ID HTTP/1.1", STATE), Callback::Ignore);
        assert_eq!(parse_callback("GET /callback?id_token=ID HTTP/1.1", STATE), Callback::Ignore);
    }

    #[test]
    fn ignores_other_paths_and_methods() {
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1", STATE), Callback::Ignore);
        assert_eq!(parse_callback("POST /callback?state=abc123&id_token=ID HTTP/1.1", STATE), Callback::Ignore);
        assert_eq!(parse_callback("garbage", STATE), Callback::Ignore);
    }

    #[test]
    fn reports_cancel_and_missing_token() {
        assert_eq!(parse_callback("GET /callback?state=abc123&error=cancelled HTTP/1.1", STATE), Callback::Failed("cancelled".into()));
        assert_eq!(parse_callback("GET /callback?state=abc123 HTTP/1.1", STATE), Callback::Failed("no-token".into()));
    }

    #[test]
    fn full_round_trip_over_a_socket() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let waiter = std::thread::spawn(move || wait_for_callback(listener, STATE));
        // A stray request first, then the real one.
        for path in ["/favicon.ico", "/callback?state=abc123&id_token=ID&access_token=AT"] {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
            let mut reply = String::new();
            s.read_to_string(&mut reply).unwrap();
            assert!(reply.starts_with("HTTP/1.1"));
        }
        assert_eq!(
            waiter.join().unwrap(),
            Ok(GoogleTokens { id_token: "ID".into(), access_token: Some("AT".into()) })
        );
    }
}
