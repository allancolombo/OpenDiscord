//! Conta da Steam aberta neste PC, para o placar do Deadlock.
//!
//! A Steam grava o id da conta logada (o "account id": os 32 bits de baixo do SteamID64) em
//! `HKCU\Software\Valve\Steam\ActiveProcess`, no valor `ActiveUser`, e põe 0 quando ninguém está
//! logado. A página do servidor usa esse número na API pública da comunidade do Deadlock
//! (deadlock-api.com): elo, partidas de hoje, última partida e partida ao vivo. O Deadlock não tem
//! API local, e a memória do jogo nunca é lida.

use windows::core::HSTRING;
use windows::Win32::Foundation::ERROR_SUCCESS;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};

const KEY: &str = r"Software\Valve\Steam\ActiveProcess";
const NAME: &str = "ActiveUser";

fn active_user() -> Option<u32> {
    let key = HSTRING::from(KEY);
    let name = HSTRING::from(NAME);
    let mut value = 0u32;
    let mut len = std::mem::size_of::<u32>() as u32;
    let err = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            &key,
            &name,
            RRF_RT_REG_DWORD,
            None,
            Some((&mut value as *mut u32).cast()),
            Some(&mut len),
        )
    };
    (err == ERROR_SUCCESS && value != 0).then_some(value)
}

/// Conta da Steam logada neste PC (None com a Steam fechada, sem login ou sem a Steam).
#[tauri::command]
pub fn steam_account() -> Option<u32> {
    active_user()
}
