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
