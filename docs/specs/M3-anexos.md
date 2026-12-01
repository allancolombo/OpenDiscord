# M3 · Anexar arquivos

## O que a pessoa consegue fazer

- Anexar um ou mais arquivos a uma mensagem de três jeitos: pelo botão de anexo na caixa de mensagem,
  arrastando arquivos para cima do canal ou colando (`Ctrl+V`) uma imagem ou arquivo copiado.
- Antes de enviar, os anexos aparecem numa fileira acima do texto, com nome, tamanho e miniatura (imagens).
  Cada um pode ser removido. O texto da mensagem fica opcional quando há anexo.
- Ao enviar, uma barra mostra o progresso do envio. Se algum arquivo falhar, nada é publicado e os anexos
  continuam na caixa para tentar de novo.
- Na mensagem publicada:
  - imagens aparecem como prévia (clicar abre a imagem em tamanho real numa nova aba);
  - vídeos e áudios aparecem com player;
  - os demais arquivos aparecem como um cartão com ícone, nome, tamanho e botão de baixar.

## Regras

- Nova permissão **Anexar arquivos**, dada ao `@everyone` por padrão (também nos servidores já existentes).
  Anexar também exige **Enviar mensagens**.
- Até **10 arquivos** por mensagem. Tamanho máximo por arquivo configurável pelo dono da instância
  (`MAX_UPLOAD_MB`, padrão 25 MB). O app avisa antes de enviar se um arquivo passar do limite.
- Os arquivos ficam numa pasta no disco do servidor (`UPLOADS_DIR`), não no banco.
- O endereço de cada arquivo é aleatório e impossível de adivinhar. Ele funciona sem login (como as fotos de
  perfil), então quem receber o link consegue abrir.
- Por segurança, só imagens (PNG, JPEG, GIF, WebP, AVIF), vídeos (MP4, WebM) e áudios (MP3, OGG, WAV, WebM)
  abrem dentro do navegador. Qualquer outro tipo, inclusive SVG e HTML, sempre é baixado como arquivo.
- Apagar a mensagem apaga os arquivos. Arquivos enviados mas nunca usados numa mensagem são apagados depois
  de 1 hora.
- Limite de envio: no máximo 20 arquivos a cada 30 segundos por pessoa.
- Editar uma mensagem muda só o texto; os anexos continuam.
