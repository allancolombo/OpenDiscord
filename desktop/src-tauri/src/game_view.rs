//! Atividades por link que o site não deixa abrir num <iframe> (o Poki, por exemplo, só aceita ser
//! aberto dentro dos próprios sites, pelo `frame-ancestors`). No app, o jogo abre numa segunda página
//! (outro WebView2) dentro da janela, por cima do quadro da atividade: para o site é uma página comum,
//! não um iframe, então ele abre. A página do servidor diz onde fica o quadro e quando esconder o jogo
//! (uma janela ou um menu do app por cima, quadro pequeno demais).
//!
//! O jogo não alcança nada do app: os comandos do app valem só para a página principal (capability
//! "pagina-do-servidor", lib.rs), o jogo nunca carrega o endereço do servidor, microfone, câmera,
//! notificações e downloads são negados, e janelas novas abrem no navegador padrão.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::{
    webview::{NewWindowResponse, PlatformWebview, WebviewBuilder},
    window::Color,
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Rect, Runtime, Webview, WebviewUrl,
};
use url::Url;

const LABEL: &str = "jogo";

/// Um jogo abre de cada vez (dois pedidos juntos não criam duas páginas com o mesmo nome).
static OPENING: Mutex<()> = Mutex::new(());

/// Onde o jogo fica: pixels da tela, a partir do canto de cima à esquerda da página do app.
#[derive(Deserialize, Clone, Copy)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Bounds {
    fn rect(self) -> Result<Rect, String> {
        let finite = [self.x, self.y, self.width, self.height].iter().all(|v| v.is_finite() && v.abs() < 100_000.0);
        if !finite || self.width < 1.0 || self.height < 1.0 {
            return Err("Posição inválida.".into());
        }
        Ok(Rect {
            position: PhysicalPosition::new(self.x.round() as i32, self.y.round() as i32).into(),
            size: PhysicalSize::new(self.width.round() as u32, self.height.round() as u32).into(),
        })
    }
}

/// O endereço do servidor, em qualquer porta (os cookies não se separam por porta): uma página de lá
/// aberta aqui teria o login do app.
fn is_server(url: &Url) -> bool {
    url.host_str().is_some() && url.host_str() == crate::server_url().host_str()
}

fn game_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|_| "Endereço inválido.".to_string())?;
    let plain = matches!(url.scheme(), "http" | "https") && url.username().is_empty() && url.password().is_none();
    if raw.len() > 2048 || !plain || is_server(&url) {
        return Err("Endereço não aceito.".into());
    }
    Ok(url)
}

fn view<R: Runtime>(app: &AppHandle<R>) -> Option<Webview<R>> {
    app.get_webview(LABEL)
}

/// Abre o jogo por cima do quadro. Um jogo que já estava aberto é trocado por este.
/// Assíncrono: criar uma página num comando síncrono trava o WebView2 (ver `Window::add_child`).
#[tauri::command]
pub async fn game_view_open<R: Runtime>(app: AppHandle<R>, url: String, bounds: Bounds) -> Result<(), String> {
    let url = game_url(&url)?;
    let rect = bounds.rect()?;
    let _one = OPENING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(old) = view(&app) {
        let _ = old.close();
    }
    let main = app.get_webview_window(crate::MAIN).ok_or("Janela do app fechada.")?;

    let nav_app = app.clone();
    let popup_app = app.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        // Todas as páginas usam o mesmo WebView2: os argumentos precisam ser iguais aos da principal.
        .additional_browser_args(crate::BROWSER_ARGS)
        .background_color(Color(0, 0, 0, 0xff))
        // O jogo navega à vontade pela web, menos para o servidor do app.
        .on_navigation(move |url| {
            let ok = matches!(url.scheme(), "http" | "https" | "about" | "blob") && !is_server(url);
            if !ok {
                crate::open_outside(&nav_app, url);
            }
            ok
        })
        // Links com target=_blank e janelas que o jogo abre vão para o navegador padrão.
        .on_new_window(move |url, _features| {
            crate::open_outside(&popup_app, &url);
            NewWindowResponse::Deny
        })
        .on_download(|_, _| false);
    let webview = main
        .as_ref()
        .window()
        .add_child(builder, rect.position, rect.size)
        .map_err(|e| e.to_string())?;
    let _ = webview.with_webview(deny_permissions);
    let _ = webview.set_focus();
    Ok(())
}

/// Leva o jogo para onde o quadro está agora; sem `bounds`, esconde (algo do app está por cima).
/// `focus`: o teclado vai para o jogo (ex.: ao entrar em tela cheia).
/// Síncrono (roda na linha principal, na ordem em que a página pede), como o fechar.
#[tauri::command]
pub fn game_view_place<R: Runtime>(app: AppHandle<R>, bounds: Option<Bounds>, focus: Option<bool>) -> Result<(), String> {
    let Some(webview) = view(&app) else { return Ok(()) };
    match bounds {
        None => webview.hide().map_err(|e| e.to_string()),
        Some(bounds) => {
            webview.set_bounds(bounds.rect()?).map_err(|e| e.to_string())?;
            webview.show().map_err(|e| e.to_string())?;
            if focus == Some(true) {
                let _ = webview.set_focus();
            }
            Ok(())
        }
    }
}

/// Fecha o jogo (saiu da atividade, a partida acabou).
#[tauri::command]
pub fn game_view_close<R: Runtime>(app: AppHandle<R>) {
    close(&app);
}

pub fn close<R: Runtime>(app: &AppHandle<R>) {
    if let Some(webview) = view(app) {
        let _ = webview.close();
    }
}

/// A página do app recarregou: o quadro que segurava o jogo sumiu. A página abre de novo se ainda
/// estiver jogando. Fora do evento do WebView2 que avisou da navegação (fechar ali dentro é arriscado).
pub fn on_main_page_load<R: Runtime>(app: &AppHandle<R>) {
    if view(app).is_some() {
        let app = app.clone();
        let _ = std::thread::Builder::new().name("concord-jogo".into()).spawn(move || close(&app));
    }
}

/// Microfone, câmera, notificações, localização...: negados sem perguntar. Só o som toca sozinho.
fn deny_permissions(webview: PlatformWebview) {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
            COREWEBVIEW2_PERMISSION_STATE_DENY,
        },
        PermissionRequestedEventHandler,
    };
    unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            args.SetState(if kind == COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY {
                COREWEBVIEW2_PERMISSION_STATE_ALLOW
            } else {
                COREWEBVIEW2_PERMISSION_STATE_DENY
            })
        }));
        let mut token = 0i64;
        let _ = core.add_PermissionRequested(&handler, &mut token);
    }
}
