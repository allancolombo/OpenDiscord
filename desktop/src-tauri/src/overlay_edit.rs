//! Arrumar a sobreposição por cima do próprio jogo: uma janela transparente cobre o monitor, mostra
//! cada parte no lugar dela e deixa arrastar, esconder e mudar o tamanho. É a única janela da
//! sobreposição que recebe mouse e foco; ao fechar, o foco volta para o jogo.
//!
//! A página fala com o app pelo próprio esquema (POST /edit/save, /edit/close e /edit/ready), aceito só
//! desta janela.

use std::{
    borrow::Cow,
    sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering},
    time::Duration,
};

use tauri::{http, AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use url::Url;
use windows::Win32::{
    Foundation::{HWND, RECT},
    UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, IsWindow, SetForegroundWindow, SetWindowPos, HWND_TOPMOST, SWP_SHOWWINDOW},
};

use crate::{overlay, overlay_layout::Layout};

pub const LABEL: &str = "overlay-edit";
const PAGE: &str = include_str!("pages/overlay-edit.html");

static EDITING: AtomicBool = AtomicBool::new(false);
static READY: AtomicBool = AtomicBool::new(false);
/// Cada abertura tem um número: a conferência de uma não fecha a seguinte.
static TURN: AtomicU64 = AtomicU64::new(0);
/// Quem estava em primeiro plano (o jogo), para devolver o foco.
static BEFORE: AtomicIsize = AtomicIsize::new(0);

pub fn editing() -> bool {
    EDITING.load(Ordering::Relaxed)
}

/// Abre (pela página ou pelo atalho). Já aberta: grava e fecha. `async`: criar janela dentro de um
/// comando comum trava o app no Windows.
#[tauri::command]
pub async fn overlay_edit<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if EDITING.swap(true, Ordering::SeqCst) {
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.eval("window.done&&window.done()");
        }
        return Ok(());
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let result = open(&app);
    if let Err(err) = result {
        finished(&app);
        return Err(err);
    }
    // Uma janela transparente que não carregou prenderia o mouse: sem sinal da página, fecha.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(6));
        if TURN.load(Ordering::SeqCst) == turn && editing() && !READY.load(Ordering::SeqCst) {
            close(&app);
        }
    });
    Ok(())
}

fn open<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    READY.store(false, Ordering::SeqCst);
    let monitor = overlay::screen()
        .or_else(|| app.get_webview_window(crate::MAIN).and_then(|w| w.hwnd().ok()).and_then(overlay::monitor_of))
        .ok_or("Não achei a tela para mostrar a sobreposição.")?;
    let front = unsafe { GetForegroundWindow() };
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(front, Some(&mut pid)) };
    BEFORE.store(if pid == std::process::id() { 0 } else { front.0 as isize }, Ordering::SeqCst);
    overlay::refresh();
    let url = Url::parse(&format!("{}://localhost/edit", overlay::SCHEME)).expect("url da edição");
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(url))
        .title("Concord: arrumar a sobreposição")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .additional_browser_args(crate::BROWSER_ARGS)
        .on_navigation(overlay::own_page)
        .build()
        .map_err(|e| e.to_string())?;
    let done = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            finished(&done);
        }
    });
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    cover(hwnd, &monitor);
    // `show` antes: o Tauri só pede a frente para uma janela que ele sabe que está visível. Sem isso, o
    // atalho apertado dentro do jogo abria a tela mas o teclado e o mouse continuavam no jogo.
    let _ = window.show();
    let _ = window.set_focus();
    // De novo: ao mudar de monitor, o Windows pode refazer o tamanho pela escala nova.
    cover(hwnd, &monitor);
    Ok(())
}

fn cover(hwnd: HWND, m: &RECT) {
    unsafe {
        let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), m.left, m.top, m.right - m.left, m.bottom - m.top, SWP_SHOWWINDOW);
    }
}

/// Devolve a frente ao jogo. Antes de fechar: o Windows só aceita o pedido de quem ainda está na frente.
fn give_back() {
    let hwnd = HWND(BEFORE.swap(0, Ordering::SeqCst) as *mut _);
    unsafe {
        if !hwnd.is_invalid() && IsWindow(Some(hwnd)).as_bool() {
            let _ = SetForegroundWindow(hwnd);
        }
    }
}

fn close<R: Runtime>(app: &AppHandle<R>) {
    give_back();
    match app.get_webview_window(LABEL) {
        Some(window) => {
            let _ = window.destroy();
        }
        None => finished(app),
    }
}

fn finished<R: Runtime>(_app: &AppHandle<R>) {
    if !EDITING.swap(false, Ordering::SeqCst) {
        return;
    }
    overlay::resume();
    give_back();
}

/// Pedidos em /edit. `None`: não é desta janela (a página de uma atividade, por exemplo, não mexe aqui).
pub fn serve<R: Runtime>(app: &AppHandle<R>, label: &str, request: &http::Request<Vec<u8>>) -> Option<http::Response<Cow<'static, [u8]>>> {
    if label != LABEL {
        return None;
    }
    let status = |code: u16| http::Response::builder().status(code).body(Cow::Borrowed(&[][..])).ok();
    let post = request.method() == http::Method::POST;
    match request.uri().path() {
        "/edit" => http::Response::builder()
            .header("Content-Type", "text/html; charset=utf-8")
            .header("Cache-Control", "no-store")
            .body(Cow::Owned(PAGE.replace("__INIT__", &overlay::edit_state()).into_bytes()))
            .ok(),
        "/edit/ready" if post => {
            READY.store(true, Ordering::SeqCst);
            status(204)
        }
        path @ ("/edit/save" | "/edit/close") if post => {
            let layout = if path == "/edit/save" {
                match serde_json::from_slice::<Layout>(request.body()) {
                    Ok(layout) => Some(layout),
                    Err(_) => return status(400),
                }
            } else {
                None
            };
            // Fora daqui: este pedido vem da janela que vai fechar.
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(160));
                let main = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Some(layout) = layout {
                        overlay::save_layout(&main, layout);
                    }
                    close(&main);
                });
            });
            status(204)
        }
        _ => status(404),
    }
}
