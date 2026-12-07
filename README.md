# RADEON

Painel para artista 3D freelancer: cronômetro de foco no Blender, fila de comissões com prazos e valores
(R$, US$ e Robux), metas do dia, ranking com os amigos, integração com n8n e um companheiro com voz que
conversa com você.

## Baixar

**[⬇ RADEON-Instalador.exe](https://github.com/devRyuu7/radeon/releases/latest/download/RADEON-Instalador.exe)**

Dois cliques e pronto. Não precisa de administrador nem de Python.
Toda vez que você abre o RADEON, ele confere este repositório e já abre na versão mais nova
(seus dados, sua conta e suas chaves nunca são tocados).

> O Windows pode mostrar "O Windows protegeu o computador" porque o instalador não é assinado:
> clique em **Mais informações › Executar assim mesmo**.

## Como funciona a atualização

- `push` no `main` → quem abrir o app recebe a versão nova na tela de carregamento
  (com o app aberto, aparece um aviso "Reiniciar agora").
- O mesmo `push` gera um instalador novo em Releases (`.github/workflows/instalador.yml`).
- Antes de trocar qualquer arquivo o app confere se todos os `.py` compilam; se algo der errado,
  volta para a versão anterior (`_versao_anterior/`).

## Desenvolver

```
python RADEON.pyw                 # abre o app a partir do código
python teste_core.py              # testes
python servidor/teste_servidor.py
python empacotar/build.py         # gera empacotar/saida/RADEON-Instalador.exe (pip install pyinstaller numpy anthropic)
```

Guia completo em [LEIA-ME.md](LEIA-ME.md) · API do ranking em [servidor/API.md](servidor/API.md) ·
n8n em [N8N.md](N8N.md).

## Ranking online e amigos

Para todo mundo se ver no ranking, adicionar amigos e ver quem está online, coloque o servidor na internet (grátis, Render + Turso): veja [DEPLOY.md](DEPLOY.md).
