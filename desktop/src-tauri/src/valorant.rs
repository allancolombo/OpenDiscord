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
    /// Tamanho do grupo (1 = sozinho).
    pub party_size: i64,
    /// Id do grupo: dois amigos do OpenDiscord com o mesmo id estão jogando juntos.
    pub party_id: String,
    /// Nome Riot dos amigos (da Riot) que estão no mesmo grupo.
    pub party: Vec<String>,
    /// Elo atual ("Prata 3"), vazio sem ranque.
    pub rank: String,
    /// Última partida terminada (K/D/A e resultado).
    pub last: Option<LastMatch>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LastMatch {
    /// None = empate.
    pub won: Option<bool>,
    pub ally: i64,
    pub enemy: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub map: String,
    pub queue: String,
    /// Fim da partida (ms desde 1970).
    pub ended_at: i64,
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

fn rank_name(tier: i64) -> String {
    const NAMES: [&str; 9] = ["Ferro", "Bronze", "Prata", "Ouro", "Platina", "Diamante", "Ascendente", "Imortal", "Radiante"];
    match tier {
        t if t >= 27 => "Radiante".to_string(),
        t if t >= 3 => format!("{} {}", NAMES[((t - 3) / 3) as usize], (t - 3) % 3 + 1),
        _ => String::new(),
    }
}

fn decode_private(p: &Value) -> Option<Value> {
    let raw = p.get("private")?.as_str()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Última partida: guardada e só buscada de novo quando uma partida acaba (ou a cada 15 min),
/// porque essa vem dos servidores da Riot e não do cliente local.
struct LastCache {
    at: std::time::Instant,
    state: String,
    last: Option<LastMatch>,
}
static LAST: std::sync::Mutex<Option<LastCache>> = std::sync::Mutex::new(None);

fn fetch_last(local: &ureq::Agent, port: u16, auth: &str, puuid: &str, client_version: &str) -> Option<LastMatch> {
    let ent = get(local, port, auth, "/entitlements/v1/token")?;
    let access = ent.get("accessToken")?.as_str()?;
    let jwt = ent.get("token")?.as_str()?;
    // Servidor da conta: -ares-deployment=br nos argumentos do jogo. Brasil e América Latina ficam em "na".
    let sessions = get(local, port, auth, "/product-session/v1/external-sessions")?;
    let args = sessions
        .as_object()?
        .values()
        .find(|v| v.get("productId").and_then(Value::as_str) == Some("valorant"))?
        .pointer("/launchConfiguration/arguments")?
        .as_array()?
        .clone();
    let shard = args
        .iter()
        .filter_map(Value::as_str)
        .find_map(|a| a.strip_prefix("-ares-deployment="))
        .unwrap_or("na");
    let shard = if shard == "br" || shard == "latam" { "na" } else { shard };
    let remote = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(native_tls::TlsConnector::new().ok()?))
        .timeout(Duration::from_secs(5))
        .build();
    let call = |path: &str| -> Option<Value> {
        remote
            .get(&format!("https://pd.{shard}.a.pvp.net{path}"))
            .set("Authorization", &format!("Bearer {access}"))
            .set("X-Riot-Entitlements-JWT", jwt)
            .set("X-Riot-ClientVersion", client_version)
            .set("X-Riot-ClientPlatform", "ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9")
            .call()
            .ok()?
            .into_json()
            .ok()
    };
    let hist = call(&format!("/match-history/v1/history/{puuid}?startIndex=0&endIndex=1"))?;
    let id = hist.pointer("/History/0/MatchID")?.as_str()?.to_string();
    let m = call(&format!("/match-details/v1/matches/{id}"))?;
    let me = m.get("players")?.as_array()?.iter().find(|p| p.get("subject").and_then(Value::as_str) == Some(puuid))?;
    let team = me.get("teamId")?.as_str()?;
    let teams = m.get("teams")?.as_array()?;
    let rounds = |mine: bool| {
        teams
            .iter()
            .find(|t| (t.get("teamId").and_then(Value::as_str) == Some(team)) == mine)
            .and_then(|t| t.get("roundsWon"))
            .and_then(Value::as_i64)
            .unwrap_or(0)
    };
    let (ally, enemy) = (rounds(true), rounds(false));
    let stat = |k: &str| me.pointer(&format!("/stats/{k}")).and_then(Value::as_i64).unwrap_or(0);
    let info = m.get("matchInfo")?;
    let start = info.get("gameStartMillis").and_then(Value::as_i64).unwrap_or(0);
    let length = info.get("gameLengthMillis").and_then(Value::as_i64).unwrap_or(0);
    Some(LastMatch {
        won: if ally == enemy { None } else { Some(ally > enemy) },
        ally,
        enemy,
        kills: stat("kills"),
        deaths: stat("deaths"),
        assists: stat("assists"),
        map: map_name(info.get("mapId").and_then(Value::as_str).unwrap_or("")),
        queue: queue_name(info.get("queueID").and_then(Value::as_str).unwrap_or(""), false),
        ended_at: start + length,
    })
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
    let list = presences.get("presences")?.as_array()?;
    let is_val = |x: &&Value| x.get("product").and_then(Value::as_str) == Some("valorant");
    let mine = list.iter().filter(is_val).find(|x| x.get("puuid").and_then(Value::as_str) == Some(&puuid))?;
    let p = decode_private(mine)?;
    let s = |k: &str| find(&p, k).and_then(Value::as_str).unwrap_or("").to_string();
    let n = |k: &str| find(&p, k).and_then(Value::as_i64).unwrap_or(0);
    let custom = s("provisioningFlow") == "CustomGame" || s("customGameName") != "";
    let state = s("sessionLoopState");
    let party_id = s("partyId");
    // Amigos da Riot no mesmo grupo (quem não é amigo na Riot só entra na contagem).
    let party: Vec<String> = if party_id.is_empty() {
        Vec::new()
    } else {
        list.iter()
            .filter(is_val)
            .filter(|x| x.get("puuid").and_then(Value::as_str) != Some(&puuid))
            .filter(|x| decode_private(x).and_then(|q| find(&q, "partyId").and_then(Value::as_str).map(|id| id == party_id)).unwrap_or(false))
            .filter_map(|x| x.get("game_name").and_then(Value::as_str).map(str::to_string))
            .take(4)
            .collect()
    };
    // Última partida: busca de novo quando volta ao menu depois de jogar, ou a cada 15 min.
    let last = {
        let mut cache = LAST.lock().unwrap_or_else(|e| e.into_inner());
        let stale = match cache.as_ref() {
            None => true,
            Some(c) => (c.state != "MENUS" && state == "MENUS") || c.at.elapsed() > Duration::from_secs(15 * 60),
        };
        if stale {
            let fresh = fetch_last(&agent, port, &auth, &puuid, &s("partyClientVersion"));
            let keep = cache.as_ref().and_then(|c| c.last.clone());
            *cache = Some(LastCache { at: std::time::Instant::now(), state: state.clone(), last: fresh.or(keep) });
        } else if let Some(c) = cache.as_mut() {
            c.state = state.clone();
        }
        cache.as_ref().and_then(|c| c.last.clone())
    };
    Some(ValorantMatch {
        map: map_name(&s("matchMap")),
        queue: queue_name(&s("queueId"), custom),
        ally: n("partyOwnerMatchScoreAllyTeam"),
        enemy: n("partyOwnerMatchScoreEnemyTeam"),
        party_size: n("partySize").max(1),
        party_id,
        party,
        rank: rank_name(n("competitiveTier")),
        last,
        state,
    })
}

/// Partida do Valorant de quem está neste PC (None sem o cliente da Riot aberto).
#[tauri::command]
pub async fn valorant_match() -> Option<ValorantMatch> {
    tauri::async_runtime::spawn_blocking(read).await.ok().flatten()
}
