"""Gera o index.html de cada página de clube (ex.: juventus/index.html) a partir do index.html principal.

Uso (na raiz do repositório):  python ferramentas/gerar_paginas_clubes.py
Rode de novo sempre que o index.html principal mudar. Cada pasta de clube precisa ter um config.js (veja juventus/config.js).
A página do clube é o mesmo jogo, com:  <base href="../">  (usa dados, escudos e fotos da raiz) + o config.js da pasta.
"""
import pathlib, re, sys

raiz = pathlib.Path(__file__).resolve().parent.parent
base = (raiz / 'index.html').read_text(encoding='utf-8')
pastas = [p.parent for p in raiz.glob('*/config.js')]
if not pastas:
    sys.exit('Nenhuma pasta com config.js encontrada.')
for pasta in pastas:
    nome = pasta.name
    html = base.replace('<head>\n', '<head>\n<base href="../">\n<meta name="robots" content="noindex">\n', 1)
    html = re.sub(r'(<script src="js/dados\.js)', f'<script src="{nome}/config.js?v=' + '{v}' + r'"></script>\n\1', html, count=1)
    html = html.replace('{v}', str(int((pasta / 'config.js').stat().st_mtime)))
    html = html.replace('Seis desafios sobre o futebol paulista. Jogue, grave e compartilhe.', 'Desafios sobre o futebol paulista.')
    assert '<base href="../">' in html and f'{nome}/config.js' in html, 'index.html principal mudou de formato'
    (pasta / 'index.html').write_text(html, encoding='utf-8')
    print('gerado:', pasta / 'index.html')
