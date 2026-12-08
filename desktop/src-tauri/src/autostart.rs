//! Iniciar com o Windows: o valor "Concord" em `HKCU\...\CurrentVersion\Run` aponta para este .exe com
//! `--autostart` (e `--hidden` para abrir só na bandeja). Fica no registro da própria pessoa: não pede
//! administrador e vale tanto para o instalador quanto para o .exe avulso.
//!
//! O Gerenciador de Tarefas (aba "Aplicativos de inicialização") também desliga por fora, gravando em
//! `StartupApproved\Run`. O app lê de lá para mostrar o estado de verdade e, ao ligar de novo pelas
//! configurações, apaga essa marca para o Windows voltar a abrir o Concord.

use serde::{Deserialize, Serialize};
use windows::core::HSTRING;
use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR};
use windows::Win32::System::Registry::{
    RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const NAME: &str = "Concord";
/// Aberto pelo Windows ao entrar na conta.
const ARG: &str = "--autostart";
/// ... e sem mostrar a janela (só o ícone na bandeja).
const ARG_HIDDEN: &str = "--hidden";

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Settings {
    /// Abrir o Concord quando a pessoa entra no Windows.
    pub enabled: bool,
    /// Abrir só na bandeja, sem a janela.
    pub minimized: bool,
}

/// Abriu sozinho com o Windows pedindo para ficar na bandeja: a janela principal não aparece.
pub fn started_hidden() -> bool {
    let args: Vec<String> = std::env::args().collect();
    args.iter().any(|a| a == ARG) && args.iter().any(|a| a == ARG_HIDDEN)
}

fn command(minimized: bool) -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let mut cmd = format!("\"{}\" {ARG}", exe.display());
    if minimized {
        cmd.push(' ');
        cmd.push_str(ARG_HIDDEN);
    }
    Some(cmd)
}

/// Lê um valor do registro da pessoa (`None` se não existir ou não der para ler).
fn read(key: &str, name: &str, flags: windows::Win32::System::Registry::REG_ROUTINE_FLAGS) -> Option<Vec<u8>> {
    let key = HSTRING::from(key);
    let name = HSTRING::from(name);
    let mut len = 0u32;
    let err = unsafe { RegGetValueW(HKEY_CURRENT_USER, &key, &name, flags, None, None, Some(&mut len)) };
    if err != ERROR_SUCCESS || len == 0 {
        return None;
    }
    let mut buf = vec![0u8; len as usize];
    let err = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, &key, &name, flags, None, Some(buf.as_mut_ptr().cast()), Some(&mut len))
    };
    if err != ERROR_SUCCESS {
        return None;
    }
    buf.truncate(len as usize);
    Some(buf)
}

fn read_run() -> Option<String> {
    let bytes = read(RUN, NAME, RRF_RT_REG_SZ)?;
    let wide: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let text = String::from_utf16_lossy(&wide);
    Some(text.trim_end_matches('\0').to_string())
}

/// Desligado no Gerenciador de Tarefas: o primeiro byte é ímpar (02/06 ligado, 03/07 desligado).
fn disabled_by_windows() -> bool {
    read(APPROVED, NAME, RRF_RT_REG_BINARY).and_then(|b| b.first().copied()).is_some_and(|b| b & 1 == 1)
}

fn check(err: WIN32_ERROR, what: &str) -> Result<(), String> {
    if err == ERROR_SUCCESS || err == ERROR_FILE_NOT_FOUND {
        Ok(())
    } else {
        Err(format!("Não deu para {what} (erro {} do Windows).", err.0))
    }
}

fn delete(key: &str) -> Result<(), String> {
    let err = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(NAME)) };
    check(err, "mudar a inicialização com o Windows")
}

fn write_run(cmd: &str) -> Result<(), String> {
    let data: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
    let err = unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            &HSTRING::from(RUN),
            &HSTRING::from(NAME),
            REG_SZ.0,
            Some(data.as_ptr().cast()),
            (data.len() * 2) as u32,
        )
    };
    check(err, "ligar a inicialização com o Windows")
}

pub fn settings() -> Settings {
    match read_run() {
        Some(cmd) => Settings { enabled: !disabled_by_windows(), minimized: cmd.contains(ARG_HIDDEN) },
        // Desligado: ao ligar, o padrão é abrir só na bandeja (como o Discord).
        None => Settings { enabled: false, minimized: true },
    }
}

pub fn apply(wanted: Settings) -> Result<Settings, String> {
    if wanted.enabled {
        let cmd = command(wanted.minimized).ok_or("Não deu para achar o executável do Concord.")?;
        write_run(&cmd)?;
        // Desligado antes pelo Gerenciador de Tarefas: liga de novo.
        delete(APPROVED)?;
    } else {
        delete(RUN)?;
        delete(APPROVED)?;
    }
    Ok(settings())
}

/// Ao abrir: se está ligado e o .exe mudou de lugar (ex.: instalado de novo em outra pasta), o
/// registro passa a apontar para este. Não liga nada que estava desligado.
pub fn refresh() {
    let Some(current) = read_run() else { return };
    let Some(cmd) = command(current.contains(ARG_HIDDEN)) else { return };
    if !current.eq_ignore_ascii_case(&cmd) {
        if let Err(err) = write_run(&cmd) {
            eprintln!("iniciar com o Windows: {err}");
        }
    }
}

#[tauri::command]
pub fn autostart_settings() -> Settings {
    settings()
}

#[tauri::command]
pub fn set_autostart(settings: Settings) -> Result<Settings, String> {
    apply(settings)
}
