//! Extras da transmissão nativa:
//!
//! - **Rabiscos**: o que quem assiste desenha por cima da live aparece também para quem transmite,
//!   numa janela transparente por cima da tela (ou da janela) transmitida. A janela não pega o mouse,
//!   nunca fica com o foco, só aparece enquanto tem rabisco e fica fora da captura (os rabiscos não
//!   entram de novo na própria live).
//! - **Controle da tela**: quem transmite libera o mouse e o teclado para um amigo. A página repassa
//!   os movimentos (posição de 0 a 10000 dentro da imagem da live) e aqui viram cliques e teclas de
//!   verdade dentro da área transmitida, com SendInput.
//!
//! As duas coisas só funcionam com uma captura nativa rodando (capture.rs guarda o que está sendo
//! transmitido).

use std::{
    borrow::Cow,
    collections::HashSet,
    sync::{
        atomic::{AtomicBool, AtomicIsize, Ordering},
        Mutex,
    },
};

use serde::Deserialize;
use tauri::{http, AppHandle, Manager, Runtime};
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::{
        Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS},
        Dxgi::{CreateDXGIFactory1, IDXGIFactory1},
    },
    UI::{
        Input::KeyboardAndMouse::{
            SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY,
            KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
            MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
            MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEINPUT, MOUSE_EVENT_FLAGS, VIRTUAL_KEY,
        },
        WindowsAndMessaging::{
            GetSystemMetrics, IsWindow, SetWindowDisplayAffinity, SetWindowPos, HWND_TOPMOST, SM_CXVIRTUALSCREEN,
            SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_SHOWWINDOW,
            WDA_EXCLUDEFROMCAPTURE,
        },
    },
};

use crate::capture::{self, Target};

pub const INK_LABEL: &str = "stream-ink";
static INK_HWND: AtomicIsize = AtomicIsize::new(0);
static INK_SHOWN: AtomicBool = AtomicBool::new(false);

/// Onde fica, na tela, o que está sendo transmitido (em pixels físicos).
fn target_rect() -> Option<RECT> {
    match capture::current_target()? {
        Target::Screen(adapter, output) => unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
            let desc = factory.EnumAdapters1(adapter).ok()?.EnumOutputs(output).ok()?.GetDesc().ok()?;
            Some(desc.DesktopCoordinates)
        },
        Target::Window(raw) => unsafe {
            let hwnd = HWND(raw as *mut _);
            if !IsWindow(Some(hwnd)).as_bool() {
                return None;
            }
            let mut r = RECT::default();
            DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32).ok()?;
            Some(r)
        },
    }
}

// --- Rabiscos -------------------------------------------------------------------------------------

/// Cria a janela dos rabiscos (escondida até ter rabisco). Se falhar, o resto do app segue normal.
pub fn start<R: Runtime>(app: &AppHandle<R>, browser_args: &str) -> tauri::Result<()> {
    let window = crate::overlay::passive_window(app, INK_LABEL, "/ink", "Concord: rabiscos na live", 400.0, 300.0, browser_args)
        .min_inner_size(1.0, 1.0)
        .max_inner_size(16384.0, 16384.0)
        .build()?;
    let hwnd = crate::overlay::make_passive(&window)?;
    // Fora da captura: nem a duplicação de tela nem a captura de janela enxergam os rabiscos.
    unsafe {
        let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
    }
    INK_HWND.store(hwnd.0 as isize, Ordering::Relaxed);
    Ok(())
}

/// Os rabiscos atuais da minha live, como a página manda: cor, opacidade e pontos (0 a 10000).
#[derive(Deserialize, serde::Serialize)]
pub struct Stroke {
    color: String,
    alpha: f32,
    width: f32,
    pts: Vec<u16>,
}

#[tauri::command]
pub fn ink_draw<R: Runtime>(app: AppHandle<R>, strokes: Vec<Stroke>) -> bool {
    let raw = INK_HWND.load(Ordering::Relaxed);
    let Some(window) = app.get_webview_window(INK_LABEL) else { return false };
    if raw == 0 {
        return false;
    }
    let hwnd = HWND(raw as *mut _);
    let strokes: Vec<Stroke> = strokes
        .into_iter()
        .take(64)
        .filter(|s| s.color.len() == 7 && s.color.starts_with('#') && s.color[1..].chars().all(|c| c.is_ascii_hexdigit()))
        .map(|s| Stroke { pts: s.pts.into_iter().take(4000).map(|v| v.min(10_000)).collect(), alpha: s.alpha.clamp(0.0, 1.0), width: s.width.clamp(1.0, 24.0), ..s })
        .collect();
    let Some(rect) = target_rect().filter(|_| !strokes.is_empty()) else {
        ink_hide(hwnd);
        return false;
    };
    let json = serde_json::to_string(&strokes).unwrap_or_else(|_| "[]".into());
    let _ = window.eval(format!("window.render&&window.render({json})"));
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            rect.left,
            rect.top,
            rect.right - rect.left,
            rect.bottom - rect.top,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
    INK_SHOWN.store(true, Ordering::Relaxed);
    true
}

#[tauri::command]
pub fn ink_clear<R: Runtime>(app: AppHandle<R>) {
    let raw = INK_HWND.load(Ordering::Relaxed);
    if raw == 0 {
        return;
    }
    if let Some(window) = app.get_webview_window(INK_LABEL) {
        let _ = window.eval("window.render&&window.render([])");
    }
    ink_hide(HWND(raw as *mut _));
}

fn ink_hide(hwnd: HWND) {
    if !INK_SHOWN.swap(false, Ordering::Relaxed) {
        return;
    }
    unsafe {
        let _ = SetWindowPos(hwnd, None, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_HIDEWINDOW);
    }
}

const INK_PAGE: &str = r##"<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
canvas{position:fixed;inset:0;width:100%;height:100%}
</style></head><body><canvas id="c"></canvas><script>
const c=document.getElementById('c'),g=c.getContext('2d');
let last=[];
function draw(){
  const d=devicePixelRatio||1,w=innerWidth,h=innerHeight;
  if(c.width!==Math.round(w*d)||c.height!==Math.round(h*d)){c.width=Math.round(w*d);c.height=Math.round(h*d)}
  g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);
  const k=Math.max(1,Math.min(w,h)/540);
  for(const s of last){
    const p=s.pts;if(p.length<2)continue;
    g.globalAlpha=s.alpha;g.strokeStyle=s.color;g.lineWidth=s.width*k;g.lineCap='round';g.lineJoin='round';
    g.shadowColor='rgba(0,0,0,.55)';g.shadowBlur=3*k;
    g.beginPath();g.moveTo(p[0]/1e4*w,p[1]/1e4*h);
    if(p.length===2)g.lineTo(p[0]/1e4*w+.1,p[1]/1e4*h);
    for(let i=2;i<p.length;i+=2)g.lineTo(p[i]/1e4*w,p[i+1]/1e4*h);
    g.stroke();
  }
}
window.render=function(list){last=list;draw()};
addEventListener('resize',draw);
</script></body></html>"##;

pub fn serve_ink() -> http::Response<Cow<'static, [u8]>> {
    http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .body(Cow::Borrowed(INK_PAGE.as_bytes()))
        .expect("resposta dos rabiscos")
}

// --- Controle da tela -----------------------------------------------------------------------------

/// Um gesto de quem está controlando: mover, apertar/soltar botão, rolar, tecla.
#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum RemoteInput {
    Move { x: u16, y: u16 },
    Down { b: u8, x: u16, y: u16 },
    Up { b: u8, x: u16, y: u16 },
    Wheel { dy: i32 },
    Key { code: String, down: bool },
}

/// Botões e teclas apertados por quem controla (para soltar tudo quando o controle acaba).
static HELD: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn mouse(flags: MOUSE_EVENT_FLAGS, dx: i32, dy: i32, data: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    }
}

fn key(scan: u16, extended: bool, up: bool) -> INPUT {
    let mut flags = KEYEVENTF_SCANCODE;
    if extended {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0), wScan: scan, dwFlags: KEYBD_EVENT_FLAGS(flags.0), time: 0, dwExtraInfo: 0 } },
    }
}

/// Posição (0 a 10000 dentro da área transmitida) em coordenadas absolutas da área de trabalho
/// virtual (0 a 65535), como o SendInput quer.
fn absolute(rect: RECT, x: u16, y: u16) -> (i32, i32) {
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(2);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(2);
        let px = rect.left as f64 + (rect.right - rect.left - 1).max(0) as f64 * (x.min(10_000) as f64 / 10_000.0);
        let py = rect.top as f64 + (rect.bottom - rect.top - 1).max(0) as f64 * (y.min(10_000) as f64 / 10_000.0);
        let ax = ((px - vx as f64) * 65535.0 / (vw - 1) as f64).round() as i32;
        let ay = ((py - vy as f64) * 65535.0 / (vh - 1) as f64).round() as i32;
        (ax.clamp(0, 65535), ay.clamp(0, 65535))
    }
}

const ABS: MOUSE_EVENT_FLAGS = MOUSE_EVENT_FLAGS(MOUSEEVENTF_MOVE.0 | MOUSEEVENTF_ABSOLUTE.0 | MOUSEEVENTF_VIRTUALDESK.0);

fn button_flags(b: u8, down: bool) -> Option<MOUSE_EVENT_FLAGS> {
    Some(match (b, down) {
        (0, true) => MOUSEEVENTF_LEFTDOWN,
        (0, false) => MOUSEEVENTF_LEFTUP,
        (1, true) => MOUSEEVENTF_MIDDLEDOWN,
        (1, false) => MOUSEEVENTF_MIDDLEUP,
        (2, true) => MOUSEEVENTF_RIGHTDOWN,
        (2, false) => MOUSEEVENTF_RIGHTUP,
        _ => return None,
    })
}

/// Código da tecla (KeyboardEvent.code) → scancode do teclado (conjunto 1) e se é "estendida".
/// As teclas do Windows ficam de fora de propósito (abrir o menu Iniciar na máquina dos outros).
fn scancode(code: &str) -> Option<(u16, bool)> {
    const ROW_Q: &str = "QWERTYUIOP";
    const ROW_A: &str = "ASDFGHJKL";
    const ROW_Z: &str = "ZXCVBNM";
    if let Some(l) = code.strip_prefix("Key").filter(|l| l.len() == 1) {
        let c = l.chars().next()?;
        if let Some(i) = ROW_Q.find(c) {
            return Some((0x10 + i as u16, false));
        }
        if let Some(i) = ROW_A.find(c) {
            return Some((0x1E + i as u16, false));
        }
        if let Some(i) = ROW_Z.find(c) {
            return Some((0x2C + i as u16, false));
        }
        return None;
    }
    if let Some(d) = code.strip_prefix("Digit").and_then(|d| d.parse::<u16>().ok()) {
        return Some((if d == 0 { 0x0B } else { 0x01 + d }, false));
    }
    if let Some(n) = code.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()) {
        return match n {
            1..=10 => Some((0x3A + n, false)),
            11 => Some((0x57, false)),
            12 => Some((0x58, false)),
            _ => None,
        };
    }
    if let Some(n) = code.strip_prefix("Numpad").and_then(|n| n.parse::<usize>().ok()) {
        const PAD: [u16; 10] = [0x52, 0x4F, 0x50, 0x51, 0x4B, 0x4C, 0x4D, 0x47, 0x48, 0x49];
        return PAD.get(n).map(|&s| (s, false));
    }
    Some(match code {
        "Escape" => (0x01, false),
        "Minus" => (0x0C, false),
        "Equal" => (0x0D, false),
        "Backspace" => (0x0E, false),
        "Tab" => (0x0F, false),
        "BracketLeft" => (0x1A, false),
        "BracketRight" => (0x1B, false),
        "Enter" => (0x1C, false),
        "ControlLeft" => (0x1D, false),
        "Semicolon" => (0x27, false),
        "Quote" => (0x28, false),
        "Backquote" => (0x29, false),
        "ShiftLeft" => (0x2A, false),
        "Backslash" => (0x2B, false),
        "Comma" => (0x33, false),
        "Period" => (0x34, false),
        "Slash" => (0x35, false),
        "ShiftRight" => (0x36, false),
        "NumpadMultiply" => (0x37, false),
        "AltLeft" => (0x38, false),
        "Space" => (0x39, false),
        "CapsLock" => (0x3A, false),
        "NumLock" => (0x45, false),
        "NumpadSubtract" => (0x4A, false),
        "NumpadAdd" => (0x4E, false),
        "NumpadDecimal" => (0x53, false),
        "IntlBackslash" => (0x56, false),
        // Teclado ABNT2: a tecla "/?" ao lado do Shift direito e o "." do teclado numérico.
        "IntlRo" => (0x73, false),
        "NumpadComma" => (0x7E, false),
        "NumpadEnter" => (0x1C, true),
        "ControlRight" => (0x1D, true),
        "NumpadDivide" => (0x35, true),
        "AltRight" => (0x38, true),
        "Home" => (0x47, true),
        "ArrowUp" => (0x48, true),
        "PageUp" => (0x49, true),
        "ArrowLeft" => (0x4B, true),
        "ArrowRight" => (0x4D, true),
        "End" => (0x4F, true),
        "ArrowDown" => (0x50, true),
        "PageDown" => (0x51, true),
        "Insert" => (0x52, true),
        "Delete" => (0x53, true),
        "ContextMenu" => (0x5D, true),
        _ => return None,
    })
}

fn send(inputs: &[INPUT]) {
    unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

fn held() -> std::sync::MutexGuard<'static, Option<HashSet<String>>> {
    HELD.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub fn remote_input(input: RemoteInput) -> bool {
    let Some(rect) = target_rect() else { return false };
    match input {
        RemoteInput::Move { x, y } => {
            let (ax, ay) = absolute(rect, x, y);
            send(&[mouse(ABS, ax, ay, 0)]);
        }
        RemoteInput::Down { b, x, y } | RemoteInput::Up { b, x, y } if button_flags(b, true).is_some() => {
            let down = matches!(input, RemoteInput::Down { .. });
            let (ax, ay) = absolute(rect, x, y);
            let flags = button_flags(b, down).unwrap_or_default();
            send(&[mouse(ABS, ax, ay, 0), mouse(flags, 0, 0, 0)]);
            let mut h = held();
            let set = h.get_or_insert_with(HashSet::new);
            if down {
                set.insert(format!("mouse:{b}"));
            } else {
                set.remove(&format!("mouse:{b}"));
            }
        }
        RemoteInput::Down { .. } | RemoteInput::Up { .. } => return false,
        RemoteInput::Wheel { dy } => {
            // O navegador manda pixels (ou linhas); o Windows quer "dentes" de 120.
            let notches = (-(dy as f64) / 100.0 * 120.0).round().clamp(-1200.0, 1200.0) as i32;
            if notches != 0 {
                send(&[mouse(MOUSEEVENTF_WHEEL, 0, 0, notches)]);
            }
        }
        RemoteInput::Key { code, down } => {
            let Some((scan, ext)) = scancode(&code) else { return false };
            send(&[key(scan, ext, !down)]);
            let mut h = held();
            let set = h.get_or_insert_with(HashSet::new);
            if down {
                set.insert(code);
            } else {
                set.remove(&code);
            }
        }
    }
    true
}

/// O controle acabou: solta tudo que ficou apertado (senão uma tecla ou um clique ficariam presos).
#[tauri::command]
pub fn remote_release() {
    let list: Vec<String> = held().take().map(|s| s.into_iter().collect()).unwrap_or_default();
    for item in list {
        if let Some(b) = item.strip_prefix("mouse:").and_then(|b| b.parse::<u8>().ok()) {
            if let Some(flags) = button_flags(b, false) {
                send(&[mouse(flags, 0, 0, 0)]);
            }
        } else if let Some((scan, ext)) = scancode(&item) {
            send(&[key(scan, ext, true)]);
        }
    }
}
