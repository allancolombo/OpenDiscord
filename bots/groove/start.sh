#!/bin/sh
# Atualiza o yt-dlp antes de ligar: o YouTube muda sempre e uma versão velha para de tocar.
# GROOVE_YTDLP_UPDATE=0 desliga (por exemplo, sem internet de saída para o PyPI).
if [ "${GROOVE_YTDLP_UPDATE:-1}" != "0" ]; then
  /opt/yt-dlp/bin/pip install --no-cache-dir --disable-pip-version-check -q -U "yt-dlp[default]" \
    || echo "[groove] não consegui atualizar o yt-dlp; seguindo com a versão instalada"
fi
echo "[groove] yt-dlp $(/opt/yt-dlp/bin/yt-dlp --version)"
# exec: o node recebe o SIGTERM direto e sai da chamada antes de desligar.
exec node dist/index.js
