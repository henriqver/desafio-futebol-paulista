# Servidor das salas — "Jogar com amigos"

Servidor do modo em grupo do Desafio Futebol Paulista: salas de 2 a 8 pessoas, todos jogam as mesmas
10 rodadas ao mesmo tempo e veem o ranking da sala no fim. Roda na Cloudflare (Workers + Durable Objects),
no plano gratuito.

O site (GitHub Pages: https://henriqver.github.io/desafio-futebol-paulista/) continua igual; este servidor só guarda as salas. Enquanto o endereço dele não estiver
preenchido em `SERVIDOR_SALAS` no `index.html`, o botão "Jogar com amigos" fica escondido.

## O que fica guardado

- Só o **apelido** escolhido por quem joga, as respostas (certo/errado e pontos) e as rodadas da partida.
- Nada de nome real, e-mail, telefone ou localização. O endereço IP não é gravado pelo servidor.
- A sala é **apagada sozinha**: 30 minutos depois do fim da partida, ou 2 horas depois de criada se a
  partida nunca começar, ou na hora em que todos saem.

## Publicar (uma vez)

1. Crie uma conta em https://dash.cloudflare.com (gratuita).
2. No terminal, dentro desta pasta:
   ```
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
   O `deploy` mostra o endereço do servidor, algo como `https://desafio-fut-paulista-salas.<sua-conta>.workers.dev`.
3. No `index.html`, preencha: `const SERVIDOR_SALAS = 'https://desafio-fut-paulista-salas.<sua-conta>.workers.dev';`
4. `ORIGENS` em `wrangler.toml` limita o uso do servidor ao site do jogo (`https://henriqver.github.io`).
   Se o jogo mudar de endereço, atualize e rode `npx wrangler deploy` de novo.

## Testar no computador

```
npm install
npx wrangler dev --port 8787
```
Depois use `http://127.0.0.1:8787` como `SERVIDOR_SALAS` numa cópia local do site (no `wrangler dev`, acrescente o endereço local em `ORIGENS`).

## Ranking de teste (jogo individual)

O mesmo servidor guarda um **ranking real de teste** (`src/ranking.js`): ao fim de uma partida individual, quem
quiser digita um apelido e envia a pontuação. Ele aparece no lugar do ranking ilustrativo, com o selo "teste",
enquanto não houver participações gravadas em `dados/ranking.csv` (que sempre têm prioridade).

- **Guarda só:** apelido, pontos, acertos, data e um código aleatório do aparelho (gerado pelo jogo, sem relação com a pessoa).
  Uma linha por aparelho em cada jogo, com a melhor pontuação. Nada de IP, nome, e-mail ou localização.
- **Proteções:** pontuações impossíveis são recusadas; apelidos com palavrões/ofensas também; limite de 120 envios
  por minuto e 20 s entre envios do mesmo aparelho; no máximo 300 linhas por jogo.
- **Desligar:** no `index.html`, `const RANKING_REAL = false;` (o jogo volta ao ilustrativo), ou, sem mexer no site,
  `RANKING_ATIVO = "nao"` no `wrangler.toml` e `npx wrangler deploy` (os dados ficam guardados).
- **Consumo:** acompanhe em dash.cloudflare.com › Workers & Pages › desafio-fut-paulista-salas › Metrics.
  No plano gratuito não há cobrança: se um limite diário fosse atingido, o servidor apenas recusaria pedidos até o dia seguinte.

### Administrar (apagar apelidos, zerar)

1. Uma vez, grave a chave secreta (ela fica só na Cloudflare, fora do código):
   ```
   npx wrangler secret put RANKING_CHAVE
   ```
2. Depois, no PowerShell (troque `SUA-CHAVE`):
   ```
   $u='https://desafio-fut-paulista-salas.henriqver.workers.dev/api/ranking/admin'
   # listar tudo (ou acrescente jogo='quiz')
   Invoke-RestMethod $u -Method Post -ContentType 'application/json' -Body (@{chave='SUA-CHAVE'; acao='listar'} | ConvertTo-Json)
   # apagar uma linha (id vem da listagem)
   Invoke-RestMethod $u -Method Post -ContentType 'application/json' -Body (@{chave='SUA-CHAVE'; acao='apagar'; id=12} | ConvertTo-Json)
   # zerar um jogo (ou tudo, sem o jogo)
   Invoke-RestMethod $u -Method Post -ContentType 'application/json' -Body (@{chave='SUA-CHAVE'; acao='zerar'; jogo='quiz'} | ConvertTo-Json)
   ```
   Jogos: `carreira`, `dois-clubes`, `intruso`, `escudo`, `escalacao`, `quiz`.

Para testar no computador, crie `servidor-salas/.dev.vars` com `RANKING_CHAVE=uma-chave-local` (o arquivo não vai para o GitHub).

## Regras (ajustáveis no início de `src/index.js`)

| Constante | Valor | O que faz |
|---|---|---|
| `MAX_JOGADORES` / `MIN_JOGADORES` | 8 / 2 | tamanho da sala |
| `TEMPO_RODADA` | 20 s | igual ao jogo; usado para calcular os pontos |
| `CONTAGEM_MS` | 4 s | contagem antes da 1ª rodada |
| `ESPERA_MAX` | 2 h | sala que não começa é apagada |
| `APAGA_DEPOIS_DO_FIM` | 30 min | tempo em que o ranking fica disponível |

A pontuação é calculada no servidor (acerto: 50 a 100 pontos, conforme a rapidez; erro: 0), com a mesma
fórmula do jogo. Quem cai da internet volta para a mesma sala pelo link; quem some no meio da partida não
trava o ranking dos outros (há um prazo máximo para a partida).

## Rankings dos clubes (media day)

As páginas dos clubes (ex.: `/juventus/`) têm ranking próprio na nuvem, neste mesmo servidor, sem custo adicional:

- **Uma linha por partida**, com nome ou apelido de até 24 caracteres. Todos os celulares que abrirem a página do clube
  gravam no mesmo ranking.
- **Internet instável:** o jogo guarda a partida no celular e reenvia depois; a mesma partida nunca entra duas vezes.
- **Revisão:** `https://henriqver.github.io/desafio-futebol-paulista/ranking-clubes.html`, com a chave `RANKING_CHAVE`:
  ver as partidas de cada jogo, corrigir nomes, apagar linhas e baixar a planilha (CSV) para levar ao ranking do site principal.
- **Novo clube:** acrescente o nome da pasta em `CLUBES` (ex.: `CLUBES = "juventus,palmeiras"`) e rode `npx wrangler deploy`.

Para ativar: `npx wrangler deploy` nesta pasta (uma vez). Até lá, a página do clube guarda as partidas no celular e avisa
que o servidor ainda não foi atualizado; elas são enviadas assim que o servidor novo estiver no ar.

## Vídeos das partidas dos clubes (R2)

Na página do clube (ex.: `/juventus/`), o vídeo de cada partida é enviado sozinho, no fim, para o bucket **privado**
`desafio-videos` do Cloudflare R2 (criado no painel: classe Standard, acesso público desabilitado). O nome do jogador
digitado para o ranking fica ligado ao vídeo. Se a internet falhar, a tela avisa e o botão "Salvar vídeo" guarda no celular.

- **Equipe:** `https://henriqver.github.io/desafio-futebol-paulista/videos.html`, com a chave `RANKING_CHAVE`:
  ver, baixar (um a um ou todos) e apagar os vídeos.
- **Custo:** até 10 GB guardados por mês não há cobrança (cada vídeo tem de 10 a 40 MB). Baixe e apague depois de cada media day.
- **LGPD:** os vídeos não têm endereço público; guarde-os só pelo tempo necessário.
- **Desligar novos envios:** `VIDEOS_ATIVO = "nao"` no `wrangler.toml` + `npx wrangler deploy`.
