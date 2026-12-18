/* Página do Red Bull Bragantino (media day). Configuração lida pelo index.html desta pasta.
   Para outro clube: copie a pasta, troque estes valores, e rode  python ferramentas/gerar_paginas_clubes.py  para gerar o index.html da nova pasta. */
window.EDICAO = {
  chave: 'bragantino',                         // nome da pasta e do ranking guardado no aparelho (só letras minúsculas, números e hífen)
  clube: 'Red Bull Bragantino',                      // nome do clube como está em dados/jogadores.csv
  titulo: 'Ranking Red Bull Bragantino',
  jogos: ['carreira', 'dois-clubes', 'intruso', 'escudo'],
  destaque: [3, 5],                          // de 3 a 5 rodadas por partida com quem passou pelo clube
  videos: true,                              // envia o vídeo de cada partida para a nuvem (R2, pelo servidor)
  /* grandes nomes, intercalados com os atletas dos elencos atuais (dados/elencos-atuais.csv) */
  estrelas: ['Pelé', 'Ronaldo', 'Neymar', 'Kaká', 'Cafu', 'Rivaldo', 'Roberto Carlos', 'Rogério Ceni', 'Sócrates', 'Marcos',
    'Carlos Tévez', 'Casemiro', 'Gabriel Jesus', 'Endrick', 'Lucas Moura', 'Raí', 'Careca', 'Rivellino', 'Marcelinho Carioca',
    'Luís Fabiano', 'Denílson', 'Dida', 'Ademir da Guia', 'Djalma Santos', 'Philippe Coutinho', 'Éder Militão', 'Rodrygo',
    'Antony', 'Gabriel Martinelli', 'Alex', 'Edmundo', 'Hernanes', 'Diego', 'Elano', 'Cássio', 'Lúcio', 'Zé Roberto',
    'Dunga', 'Mauro Silva', 'Falcão', 'Javier Mascherano', 'Vampeta', 'Ganso', 'Gabriel Barbosa', 'Memphis Depay'],
  /* "Adivinhe o escudo": Série A1 e A2 de 2027 (Corinthians e Santo André ficam de fora até terem a versão sem texto do escudo) */
  escudos: ['Botafogo-SP', 'Capivariano', 'Ferroviária', 'Guarani', 'Juventus-SP', 'Mirassol', 'Noroeste', 'Novorizontino',
    'Palmeiras', 'Portuguesa', 'Primavera', 'Red Bull Bragantino', 'Santos', 'São Bernardo', 'São Paulo',
    'Monte Azul', 'São José', 'Inter de Limeira', 'Ituano', 'Portuguesa Santista', 'Velo Clube', 'Linense', 'Água Santa',
    'Votuporanguense', 'Taubaté', 'Sertãozinho', 'Marília', 'Ponte Preta', 'Osasco Sporting', 'XV de Piracicaba']
};
