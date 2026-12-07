//! Placar do Valorant pela API local do cliente da Riot (a mesma que os trackers usam).
//!
//! O cliente da Riot abre um servidor HTTPS em 127.0.0.1 com certificado próprio; a porta e a
//! senha ficam no `lockfile`. A presença da própria pessoa (`/chat/v4/presences`) traz, num JSON
//! em base64, o estado da partida, o mapa, a fila e o placar. Só lemos a API: nada de memória
//! do jogo (o Vanguard bane quem mexe nela).

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ValorantMatch {
    /// MENUS, PREGAME (escolhendo agente) ou INGAME.
    pub state: String,
    /// Nome do mapa ("Ascent"), vazio no menu.
    pub map: String,
    /// Fila em português ("Competitivo"), vazio se não souber.
    pub queue: String,
    pub ally: i64,
    pub enemy: i64,
}

fn lockfile() -> Option<(u16, String)> {
    let base = std::env::var("LOCALAPPDATA").ok()?;
    let text = std::fs::read_to_string(format!(r"{base}\Riot Games\Riot Client\Config\lockfile")).ok()?;
    // nome:pid:porta:senha:protocolo
    let parts: Vec<&str> = text.trim().split(':').collect();
    if parts.len() < 5 {
        return None;
    }
    Some((parts[2].parse().ok()?, parts[3].to_string()))
}

fn get(agent: &ureq::Agent, port: u16, auth: &str, path: &str) -> Option<Value> {
    agent
        .get(&format!("https://127.0.0.1:{port}{path}"))
        .set("Authorization", auth)
        .call()
        .ok()?
        .into_json()
        .ok()
}

/// Procura a chave no objeto ou em qualquer objeto dentro dele (a Riot já mudou o formato:
/// antes tudo no topo, hoje em `matchPresenceData` / `partyPresenceData`).
fn find<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    let obj = v.as_object()?;
    if let Some(x) = obj.get(key) {
        return Some(x);
    }
    obj.values().find_map(|x| find(x, key))
}

fn map_name(path: &str) -> String {
    let code = path.rsplit('/').next().unwrap_or("");
    let name = match code {
        "Ascent" => "Ascent",
        "Bonsai" => "Split",
        "Duality" => "Bind",
        "Triad" => "Haven",
        "Port" => "Icebox",
        "Foxtrot" => "Breeze",
        "Canyon" => "Fracture",
        "Pitt" => "Pearl",
        "Jam" => "Lotus",
        "Juliett" => "Sunset",
        "Infinity" => "Abyss",
        "Rook" => "Corrode",
        "Range" | "PovegliaV2" => "Campo de treino",
        "HURM_Alley" => "District",
        "HURM_Yard" => "Piazza",
        "HURM_Bowl" => "Kasbah",
        "HURM_Helix" => "Drift",
        "HURM_HighTide" => "Glitch",
        "" => "",
        other => other,
    };
    name.to_string()
}

fn queue_name(id: &str, custom: bool) -> String {
    let name = match id {
        "competitive" => "Competitivo",
        "unrated" => "Sem ranque",
        "swiftplay" => "Partida rápida",
        "spikerush" => "Disputa da Spike",
        "deathmatch" => "Mata-mata",
        "hurm" => "Mata-mata em equipe",
        "ggteam" => "Escalada",
        "premier" => "Premier",
        "newmap" => "Mapa novo",
        _ if custom => "Personalizada",
        _ => "",
    };
    name.to_string()
}

fn read() -> Option<ValorantMatch> {
    let (port, password) = lockfile()?;
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .ok()?;
    let agent = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(tls))
        .timeout(Duration::from_secs(3))
        .build();
    let auth = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("riot:{password}")));
    let me = get(&agent, port, &auth, "/chat/v1/session")?;
    let puuid = me.get("puuid")?.as_str()?.to_string();
    let presences = get(&agent, port, &auth, "/chat/v4/presences")?;
    let mine = presences
        .get("presences")?
        .as_array()?
        .iter()
        .find(|p| p.get("puuid").and_then(Value::as_str) == Some(&puuid) && p.get("product").and_then(Value::as_str) == Some("valorant"))?;
    let raw = mine.get("private")?.as_str()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw).ok()?;
    let p: Value = serde_json::from_slice(&bytes).ok()?;
    let s = |k: &str| find(&p, k).and_then(Value::as_str).unwrap_or("").to_string();
    let n = |k: &str| find(&p, k).and_then(Value::as_i64).unwrap_or(0);
    let custom = s("provisioningFlow") == "CustomGame" || s("customGameName") != "";
    Some(ValorantMatch {
        state: s("sessionLoopState"),
        map: map_name(&s("matchMap")),
        queue: queue_name(&s("queueId"), custom),
        ally: n("partyOwnerMatchScoreAllyTeam"),
        enemy: n("partyOwnerMatchScoreEnemyTeam"),
    })
}

/// Partida do Valorant de quem está neste PC (None sem o cliente da Riot aberto).
#[tauri::command]
pub async fn valorant_match() -> Option<ValorantMatch> {
    tauri::async_runtime::spawn_blocking(read).await.ok().flatten()
}
