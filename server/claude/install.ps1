# OpenDiscord: instala o conector do Claude nesta maquina (Windows).
#
# Rodado pelo comando que o painel mostra ao gerar um token (Configuracoes > Admin > Claude):
#   $OdToken='odc_...'; $OdUrl='https://seu-concord'; irm "$OdUrl/api/claude-link/install.ps1" -Headers @{Authorization="Bearer $OdToken"} | iex
#
# Baixa o opendiscord-claude.mjs para %LOCALAPPDATA%\OpenDiscordClaude, cria o iniciar.cmd (com o
# token, so na pasta do seu usuario), pergunta se deve rodar junto com o Windows e se deve iniciar
# agora. Texto sem acento de proposito: o PowerShell 5.1 nem sempre le o UTF-8 que chega pela rede.

$ErrorActionPreference = 'Stop'

if (-not $OdToken -or -not $OdUrl) {
  Write-Host 'Use o comando completo copiado do painel (Admin > Claude): ele traz o token e o endereco.' -ForegroundColor Yellow
  return
}
$OdUrl = $OdUrl.TrimEnd('/')

Write-Host ''
Write-Host '== OpenDiscord: conector do Claude ==' -ForegroundColor Cyan

$dir = Join-Path $env:LOCALAPPDATA 'OpenDiscordClaude'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$script = Join-Path $dir 'opendiscord-claude.mjs'
$launcher = Join-Path $dir 'iniciar.cmd'

Write-Host "Baixando o script para $dir ..."
Invoke-WebRequest -Uri "$OdUrl/api/claude-link/script" -Headers @{ Authorization = "Bearer $OdToken" } -OutFile $script -UseBasicParsing

# O que o script precisa: Node 18+ e o Claude Code instalado e logado.
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host 'Atencao: o Node.js nao foi encontrado. Instale o Node 18 ou mais novo (https://nodejs.org) antes de iniciar.' -ForegroundColor Yellow
} else {
  $major = [int](((& node -v) -replace '^v', '').Split('.')[0])
  if ($major -lt 18) { Write-Host "Atencao: o Node instalado e o $major; o script precisa do 18 ou mais novo." -ForegroundColor Yellow }
}
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  Write-Host 'Atencao: o Claude Code nao foi encontrado. Instale e faca login nele (comando "claude") antes de iniciar.' -ForegroundColor Yellow
}

# Permissao para o painel de ideias pedir versoes: so nesta maquina, com a pasta do repositorio.
$repoArg = ''
Write-Host ''
Write-Host 'Versoes pelo painel de ideias: o Claude implementa as ideias numa branch nova do repositorio,'
Write-Host 'o script confere o typecheck e envia so a branch. O merge na master (que publica a versao)'
Write-Host 'so acontece quando voce clicar em Publicar no painel.'
$allow = Read-Host 'Permitir que o Claude altere o codigo do OpenDiscord nesta maquina? (S/N)'
if ($allow -match '^[sSyY]') {
  $default = 'C:\projetos\OpenDiscord'
  $repo = Read-Host "Pasta do repositorio (Enter para $default)"
  if (-not $repo) { $repo = $default }
  $repo = $repo.Trim('"').TrimEnd([char]92)
  if (-not (Test-Path (Join-Path $repo '.git'))) {
    Write-Host "Essa pasta nao e um repositorio git: $repo. Versoes pelo painel ficam desligadas (rode o comando de novo para tentar outra)." -ForegroundColor Yellow
  } elseif (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host 'O git nao foi encontrado. Versoes pelo painel ficam desligadas.' -ForegroundColor Yellow
  } else {
    $repoArg = " --repo `"$repo`""
    Write-Host "Liberado no repositorio $repo. O git desta maquina precisa conseguir dar push no GitHub." -ForegroundColor Green
  }
} else {
  Write-Host 'Sem permissao: o painel nao consegue pedir versoes a esta maquina.'
}

# Iniciador: reinicia sozinho se a conexao cair.
$lines = @(
  '@echo off',
  'title OpenDiscord - Claude',
  "set `"OPENDISCORD_TOKEN=$OdToken`"",
  ':loop',
  "node `"%~dp0opendiscord-claude.mjs`" --url $OdUrl$repoArg",
  'echo O conector parou. Tentando de novo em 10 segundos (feche a janela para sair)...',
  'timeout /t 10 /nobreak >nul',
  'goto loop'
)
Set-Content -Path $launcher -Value $lines -Encoding ASCII
Write-Host "Pronto: $launcher"

$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'OpenDiscord Claude.lnk'
$auto = Read-Host 'Rodar automaticamente quando o Windows iniciar? (S/N)'
if ($auto -match '^[sSyY]') {
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut($startup)
  $lnk.TargetPath = $launcher
  $lnk.WorkingDirectory = $dir
  $lnk.WindowStyle = 7  # minimizado
  $lnk.Description = 'OpenDiscord: conector do Claude'
  $lnk.Save()
  Write-Host 'Vai abrir sozinho (minimizado) quando o Windows iniciar.' -ForegroundColor Green
} elseif (Test-Path $startup) {
  Remove-Item $startup -Force
  Write-Host 'Tirado da inicializacao do Windows.'
}

$now = Read-Host 'Iniciar o conector agora? (S/N)'
if ($now -match '^[sSyY]') {
  Start-Process -FilePath $launcher -WorkingDirectory $dir -WindowStyle Minimized
  Write-Host 'Iniciado numa janela minimizada. O painel mostra "conectado" em alguns segundos.' -ForegroundColor Green
} else {
  Write-Host "Para iniciar depois, abra: $launcher"
}
Write-Host "Para desinstalar: apague a pasta $dir e o atalho 'OpenDiscord Claude' da pasta Inicializar (Win+R, shell:startup)."
