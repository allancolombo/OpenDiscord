//! Janela principal sem a moldura branca do Windows: a página do servidor desenha a própria barra de
//! título escura (voltar/avançar, tela atual, menções, ajuda, minimizar/maximizar/fechar).
//!
//! A página vem do servidor e pode ser mais antiga que o app (ou nem carregar, sem internet). Por isso
//! a moldura só fica escondida enquanto a página confirma que desenhou a barra (`titlebar_ready`): se
//! ela não confirmar alguns segundos depois de carregar, a moldura do Windows volta e a janela continua
//! podendo ser movida e fechada.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use tauri::{webview::PageLoadEvent, Runtime, WebviewWindow};

/// Marca lida pela página: este app abre sem moldura e espera a barra dela.
pub const PAGE_FLAG: &str = "window.__CONCORD_TITLEBAR__ = true;";

/// Quanto esperar a página confirmar a barra depois de terminar de carregar.
const FALLBACK: Duration = Duration::from_secs(4);

static LOAD: AtomicU64 = AtomicU64::new(0);
static READY: AtomicBool = AtomicBool::new(false);

/// Borda fina da janela no Windows 11 (sem moldura ela seria clara): da cor da barra.
pub fn style<R: Runtime>(window: &WebviewWindow<R>) {
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};
    let Ok(hwnd) = window.hwnd() else { return };
    // COLORREF é 0x00BBGGRR: #1a1d24.
    let color: u32 = 0x00241d1a;
    unsafe {
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &color as *const u32 as *const _, std::mem::size_of::<u32>() as u32);
    }
}

pub fn on_page_load<R: Runtime>(window: &WebviewWindow<R>, event: PageLoadEvent) {
    match event {
        PageLoadEvent::Started => {
            LOAD.fetch_add(1, Ordering::SeqCst);
            READY.store(false, Ordering::SeqCst);
        }
        PageLoadEvent::Finished => {
            let load = LOAD.load(Ordering::SeqCst);
            let window = window.clone();
            let _ = std::thread::Builder::new().name("concord-titlebar".into()).spawn(move || {
                std::thread::sleep(FALLBACK);
                if LOAD.load(Ordering::SeqCst) == load && !READY.load(Ordering::SeqCst) {
                    let _ = window.set_decorations(true);
                }
            });
        }
    }
}

/// A página desenhou a barra de título: a janela fica (ou volta a ficar) sem a moldura do Windows.
#[tauri::command]
pub fn titlebar_ready<R: Runtime>(window: WebviewWindow<R>) {
    if window.label() != crate::MAIN {
        return;
    }
    READY.store(true, Ordering::SeqCst);
    if window.is_decorated().unwrap_or(false) {
        let _ = window.set_decorations(false);
    }
}
