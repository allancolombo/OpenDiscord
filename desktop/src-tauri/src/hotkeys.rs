//! Atalhos que funcionam com outro programa em foco (ex.: dentro do jogo): silenciar, ensurdecer e
//! apertar para falar. A página do servidor diz quais teclas quer (`set_global_keys`) e o app avisa
//! a página quando elas são apertadas e soltas (`window.__concordGlobalKey(id, apertada)`).
//!
//! Usa os ganchos de baixo nível do Windows (WH_KEYBOARD_LL / WH_MOUSE_LL), que só observam: a tecla
//! continua chegando ao jogo, como no Discord. Com o próprio Concord em foco o app não avisa nada,
//! porque a página já trata as teclas sozinha.

use std::sync::{Mutex, OnceLock};

use serde::Deserialize;
use tauri::{AppHandle, Manager, Runtime};
use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::Threading::GetCurrentProcessId,
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT},
        WindowsAndMessaging::{
            CallNextHookEx, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId, SetWindowsHookExW, HHOOK,
            KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN,
            WM_SYSKEYUP, WM_XBUTTONDOWN, WM_XBUTTONUP, XBUTTON1, XBUTTON2,
        },
    },
};

/// Um atalho como a página manda: `combo` no formato dela ("Ctrl+Shift+M", "F9") ou, para apertar
/// para falar, o código da tecla ("KeyV", "ControlLeft", "Mouse4").
#[derive(Clone, Debug, Deserialize)]
pub struct GlobalKey {
    pub id: String,
    pub combo: String,
    /// Avisa também quando solta (apertar para falar). Os outros só disparam ao apertar.
    #[serde(default)]
    pub hold: bool,
}

/// Tecla (ou botão do mouse) + modificadores exigidos.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Input {
    Key(u16),
    Mouse(u8),
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Binding {
    id: String,
    input: Input,
    ctrl: bool,
    alt: bool,
    shift: bool,
    hold: bool,
}

struct State {
    bindings: Vec<Binding>,
    /// Atalhos apertados agora (para não repetir enquanto segura e para avisar ao soltar).
    down: Vec<String>,
}

static STATE: Mutex<State> = Mutex::new(State { bindings: Vec::new(), down: Vec::new() });
type Notify = Box<dyn Fn(&str, bool) + Send + Sync>;
static NOTIFY: OnceLock<Notify> = OnceLock::new();

fn state() -> std::sync::MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub fn set_global_keys(keys: Vec<GlobalKey>) {
    let bindings = keys.iter().filter_map(parse).collect();
    let mut s = state();
    s.bindings = bindings;
    s.down.clear();
}

/// "Ctrl+Shift+M" → Ctrl + Shift + VK 'M'. Combinação que não dá para ler fica de fora.
fn parse(key: &GlobalKey) -> Option<Binding> {
    let parts: Vec<&str> = key.combo.split('+').filter(|p| !p.is_empty()).collect();
    let (last, mods) = parts.split_last()?;
    let (mut ctrl, mut alt, mut shift) = (false, false, false);
    for m in mods {
        match *m {
            "Ctrl" => ctrl = true,
            "Alt" => alt = true,
            "Shift" => shift = true,
            _ => return None,
        }
    }
    let input = match *last {
        "Mouse4" => Input::Mouse(4),
        "Mouse5" => Input::Mouse(5),
        name => Input::Key(vk_of(name)?),
    };
    Some(Binding { id: key.id.clone(), input, ctrl, alt, shift, hold: key.hold })
}

/// Nome da tecla na página (nome curto do atalho ou `KeyboardEvent.code`) → tecla virtual do Windows.
fn vk_of(name: &str) -> Option<u16> {
    let b = name.as_bytes();
    // "M", "7"
    if b.len() == 1 && (b[0].is_ascii_uppercase() || b[0].is_ascii_digit()) {
        return Some(u16::from(b[0]));
    }
    // "KeyM", "Digit7", "Numpad7"
    if let Some(c) = name.strip_prefix("Key").filter(|c| c.len() == 1) {
        return vk_of(c);
    }
    if let Some(c) = name.strip_prefix("Digit").filter(|c| c.len() == 1) {
        return vk_of(c);
    }
    if let Some(d) = name.strip_prefix("Numpad").and_then(|d| d.parse::<u16>().ok()).filter(|d| *d <= 9) {
        return Some(0x60 + d);
    }
    // F1–F24
    if let Some(n) = name.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=24).contains(n)) {
        return Some(0x70 + n - 1);
    }
    Some(match name {
        "Space" => 0x20,
        "Enter" => 0x0D,
        "Tab" => 0x09,
        "Escape" => 0x1B,
        "Backspace" => 0x08,
        "Delete" => 0x2E,
        "Insert" => 0x2D,
        "Home" => 0x24,
        "End" => 0x23,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "ArrowLeft" => 0x25,
        "ArrowUp" => 0x26,
        "ArrowRight" => 0x27,
        "ArrowDown" => 0x28,
        "CapsLock" => 0x14,
        "Pause" => 0x13,
        "ScrollLock" => 0x91,
        "ShiftLeft" => 0xA0,
        "ShiftRight" => 0xA1,
        "ControlLeft" => 0xA2,
        "ControlRight" => 0xA3,
        "AltLeft" => 0xA4,
        "AltRight" => 0xA5,
        "Backquote" | "`" => 0xC0,
        "Minus" | "-" => 0xBD,
        "Equal" | "=" => 0xBB,
        "BracketLeft" | "[" => 0xDB,
        "BracketRight" | "]" => 0xDD,
        "Backslash" | "\\" => 0xDC,
        "Semicolon" | ";" => 0xBA,
        "Quote" | "'" => 0xDE,
        "Comma" | "," => 0xBC,
        "Period" | "." => 0xBE,
        "Slash" | "/" => 0xBF,
        "NumpadAdd" => 0x6B,
        "NumpadSubtract" => 0x6D,
        "NumpadMultiply" => 0x6A,
        "NumpadDivide" => 0x6F,
        "NumpadDecimal" => 0x6E,
        _ => return None,
    })
}

fn pressed(vk: VIRTUAL_KEY) -> bool {
    unsafe { GetAsyncKeyState(i32::from(vk.0)) as u16 & 0x8000 != 0 }
}

/// O Concord (janela principal ou o ícone) está em primeiro plano?
fn concord_in_front() -> bool {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        pid == GetCurrentProcessId()
    }
}

/// `vk` é a própria tecla de um modificador (Ctrl/Alt/Shift esquerdo ou direito)?
fn is_modifier(vk: u16) -> bool {
    matches!(vk, 0x10 | 0x11 | 0x12 | 0xA0..=0xA5)
}

/// Uma tecla/botão foi apertada ou solta: vê quais atalhos disparam.
fn handle(input: Input, is_down: bool) {
    let Some(notify) = NOTIFY.get() else { return };
    let mut fire: Vec<(String, bool)> = Vec::new();
    {
        let mut s = state();
        if s.bindings.is_empty() {
            return;
        }
        let in_front = concord_in_front();
        let (ctrl, alt, shift) = (
            pressed(VK_CONTROL) || pressed(VK_LWIN) || pressed(VK_RWIN),
            pressed(VK_MENU),
            pressed(VK_SHIFT),
        );
        let bindings = s.bindings.clone();
        for b in &bindings {
            if b.input != input {
                continue;
            }
            let was_down = s.down.contains(&b.id);
            if is_down {
                if was_down || in_front {
                    continue;
                }
                // Apertar para falar vale com qualquer modificador junto (correr + falar);
                // os outros atalhos exigem exatamente os modificadores escolhidos.
                let mods_ok = if b.hold {
                    true
                } else {
                    let self_mod = matches!(b.input, Input::Key(vk) if is_modifier(vk));
                    self_mod || (b.ctrl == ctrl && b.alt == alt && b.shift == shift)
                };
                if !mods_ok {
                    continue;
                }
                s.down.push(b.id.clone());
                fire.push((b.id.clone(), true));
            } else if was_down {
                s.down.retain(|id| id != &b.id);
                if b.hold {
                    fire.push((b.id.clone(), false));
                }
            }
        }
    }
    for (id, down) in fire {
        notify(&id, down);
    }
}

/// Último toque em tecla ou mouse visto pelos ganchos (ms desde 1970). Alguns jogos em tela cheia
/// não atualizam o "último uso" do Windows; os ganchos veem a entrada mesmo assim.
pub static LAST_INPUT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn touch() {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    LAST_INPUT.store(now, std::sync::atomic::Ordering::Relaxed);
}

unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        touch();
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        let vk = info.vkCode as u16;
        match msg {
            WM_KEYDOWN | WM_SYSKEYDOWN => handle_key(vk, true),
            WM_KEYUP | WM_SYSKEYUP => handle_key(vk, false),
            _ => {}
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

/// Ctrl/Shift/Alt chegam como esquerdo/direito (0xA0–0xA5); um atalho "ShiftLeft" casa só com o
/// esquerdo, mas o PTT pode ter sido gravado como código genérico também.
fn handle_key(vk: u16, is_down: bool) {
    handle(Input::Key(vk), is_down);
    let generic = match vk {
        0xA0 | 0xA1 => Some(0x10),
        0xA2 | 0xA3 => Some(0x11),
        0xA4 | 0xA5 => Some(0x12),
        _ => None,
    };
    if let Some(g) = generic {
        handle(Input::Key(g), is_down);
    }
}

unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        touch();
        let msg = wparam.0 as u32;
        if msg == WM_XBUTTONDOWN || msg == WM_XBUTTONUP {
            let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
            let button = (info.mouseData >> 16) as u16;
            let n = if button == XBUTTON1 { Some(4) } else if button == XBUTTON2 { Some(5) } else { None };
            if let Some(n) = n {
                handle(Input::Mouse(n), msg == WM_XBUTTONDOWN);
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

/// Liga os ganchos numa thread própria (os ganchos de baixo nível precisam de um laço de mensagens).
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let _ = NOTIFY.set(Box::new(move |id, down| {
        if let Some(main) = app.get_webview_window(crate::MAIN) {
            let id = serde_json::to_string(id).unwrap_or_default();
            let _ = main.eval(format!("window.__concordGlobalKey&&window.__concordGlobalKey({id},{down})"));
        }
    }));
    let _ = std::thread::Builder::new().name("concord-atalhos".into()).spawn(|| unsafe {
        let _kb: HHOOK = match SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), None, 0) {
            Ok(h) => h,
            Err(err) => {
                eprintln!("atalhos globais desativados: {err}");
                return;
            }
        };
        let _mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), None, 0);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(combo: &str, hold: bool) -> Option<Binding> {
        parse(&GlobalKey { id: "x".into(), combo: combo.into(), hold })
    }

    #[test]
    fn combinacoes_da_pagina() {
        let b = key("Ctrl+Shift+M", false).expect("lê");
        assert_eq!((b.input, b.ctrl, b.alt, b.shift), (Input::Key(u16::from(b'M')), true, false, true));
        assert_eq!(key("F9", false).map(|b| b.input), Some(Input::Key(0x78)));
        assert_eq!(key("Alt+ArrowUp", false).map(|b| b.input), Some(Input::Key(0x26)));
        assert_eq!(key("Ctrl+/", false).map(|b| b.input), Some(Input::Key(0xBF)));
        assert!(key("Super+M", false).is_none());
        assert!(key("", false).is_none());
    }

    #[test]
    fn teclas_de_apertar_para_falar() {
        assert_eq!(key("KeyV", true).map(|b| b.input), Some(Input::Key(u16::from(b'V'))));
        assert_eq!(key("Digit4", true).map(|b| b.input), Some(Input::Key(u16::from(b'4'))));
        assert_eq!(key("ControlLeft", true).map(|b| b.input), Some(Input::Key(0xA2)));
        assert_eq!(key("Mouse4", true).map(|b| b.input), Some(Input::Mouse(4)));
        assert_eq!(key("Numpad0", true).map(|b| b.input), Some(Input::Key(0x60)));
        assert!(key("TeclaInventada", true).is_none());
    }
}
