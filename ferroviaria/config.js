/* Página da Ferroviária (media day). Configuração lida pelo index.html desta pasta.
   Para outro clube: copie a pasta, troque estes valores, e rode  python ferramentas/gerar_paginas_clubes.py  para gerar o index.html da nova pasta. */
window.EDICAO = {
  chave: 'ferroviaria',                        // nome da pasta e do ranking no servidor (só letras minúsculas, números e hífen)
  clube: 'Ferroviária',                        // nome do clube como está em dados/jogadores.csv
  titulo: 'Ranking Ferroviária',
  jogos: ['carreira', 'dois-clubes', 'intruso', 'escudo'],
  destaque: [3, 5],                          // de 3 a 5 rodadas por partida com quem passou pelo clube
  /* demais rodadas: ídolos dos grandes clubes e da Seleção, intercalados com atletas dos elencos atuais */
  alternar: ['estrela', 'atual'],
  videos: true,                              // envia o vídeo de cada partida para a nuvem (R2, pelo servidor)
  /* ídolos dos grandes clubes paulistas e craques da Seleção */
  estrelas: [
    /* Seleção e craques */
    'Pelé', 'Ronaldo', 'Neymar', 'Kaká', 'Cafu', 'Rivaldo', 'Roberto Carlos', 'Casemiro', 'Gabriel Jesus', 'Philippe Coutinho',
    'Éder Militão', 'Marquinhos', 'Rodrygo', 'Lúcio', 'Dunga', 'Falcão', 'Endrick', 'Antony', 'Gabriel Martinelli', 'Bremer',
    /* Corinthians */
    'Sócrates', 'Rivellino', 'Marcelinho Carioca', 'Casagrande', 'Neto', 'Ronaldo Giovanelli', 'Cássio', 'Vampeta', 'Ricardinho',
    'Edílson', 'Carlos Tévez', 'Biro-Biro', 'Wladimir', 'Basílio', 'Viola', 'Luizão', 'Gamarra', 'Dida', 'Paulinho', 'Elias',
    'Ralf', 'Emerson Sheik', 'Renato Augusto', 'Fábio Santos', 'Fagner', 'Danilo', 'Chicão', 'Freddy Rincón', 'Yuri Alberto',
    /* Palmeiras */
    'Ademir da Guia', 'Marcos', 'Evair', 'Edmundo', 'Zinho', 'César Sampaio', 'Alex', 'Leivinha', 'Dudu', 'Raphael Veiga',
    'Weverton', 'Gustavo Gómez', 'Valdivia', 'Djalma Santos', 'Luís Pereira', 'Fernando Prass', 'Mazinho', 'Rony', 'Zé Roberto',
    /* São Paulo */
    'Rogério Ceni', 'Raí', 'Careca', 'Müller', 'Zetti', 'Luís Fabiano', 'Diego Lugano', 'Hernanes', 'Lucas Moura', 'Serginho Chulapa',
    'Leonardo', 'Ricardo Rocha', 'Palhinha', 'Denílson', 'Amoroso', 'Mineiro', 'Miranda', 'Aloísio Chulapa', 'Jonathan Calleri', 'Silas',
    /* Santos */
    'Ganso', 'Diego', 'Elano', 'Giovanni', 'Edu Dracena', 'Léo', 'Ricardo Oliveira', 'Gabriel Barbosa', 'Marcos Assunção', 'Carlos Alberto Torres'
  ],
  /* "Adivinhe o escudo": Série A1 e A2 de 2027 (Corinthians e Santo André ficam de fora até terem a versão sem texto do escudo) */
  escudos: ['Botafogo-SP', 'Capivariano', 'Ferroviária', 'Guarani', 'Juventus-SP', 'Mirassol', 'Noroeste', 'Novorizontino',
    'Palmeiras', 'Portuguesa', 'Primavera', 'Red Bull Bragantino', 'Santos', 'São Bernardo', 'São Paulo',
    'Monte Azul', 'São José', 'Inter de Limeira', 'Ituano', 'Portuguesa Santista', 'Velo Clube', 'Linense', 'Água Santa',
    'Votuporanguense', 'Taubaté', 'Sertãozinho', 'Marília', 'Ponte Preta', 'Osasco Sporting', 'XV de Piracicaba']
};
