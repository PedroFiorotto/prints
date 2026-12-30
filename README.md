# ☁️🎮 Cloud Prints — Seus Prints de Jogos na Nuvem

**Cloud Prints** é uma galeria pessoal de capturas de tela (prints), memórias e registro de **horas jogadas** com visual Neo-OS pixelado, animações fluidas e arquitetura híbrida **Offline-First (IndexedDB) + Sincronização em Tempo Real (Firebase Firestore)**.

Projetado para rodar **100% estático no GitHub Pages** (sem backend próprio e sem etapa obrigatória de build), funcionando instantaneamente no computador e no celular.

---

## ✨ Principais Recursos

- **⏱ Controle Completo de Horas Jogadas (`Horas Jogadas`)**:
  - Defina horas jogadas (com suporte a decimais como `42.5h`), status (`Jogando`, `Zerado`, `100% / Platina`, `Pausado`, `Backlog`), avaliação (`1–5 ★`), favorito (`♥`) e diário/notas em cada jogo.
  - Painel rápido na página do jogo com botões instantâneos (`-1h`, `+0.5h`, `+1h`, `+5h`) e campo direto para salvar o tempo exato após cada sessão.
  - Contador global de **Jogos**, **Prints** e **Horas Jogadas** no topo da tela.
  - Registro opcional das **horas no momento do print** para marcar conquistas e chefes (`⏱ 35h`).
- **📊 Painel de Estatísticas (`STATS.EXE`)**:
  - Visão geral com total de horas, média por jogo, distribuição por status de conclusão, **Top 5 jogos mais jogados** com barras de progresso pixeladas e tags mais registradas.
- **🔎 Toolbar Inteligente da Biblioteca, Ordenação & Edição em Massa de Prints**:
  - Na biblioteca: busca instantânea, filtros rápidos por chips (`Todos`, `♥ Favoritos`, `🎮 Jogando`, `🏆 Zerados`, `💎 100%`, `⏸ Pausados`, `📌 Backlog`) e ordenação de jogos.
  - Em cada jogo (`GALERIA_PRINTS.EXE`): ordenação dedicada das prints (`Adicionadas por último`, `Mais antigas`, `Nome / Legenda A–Z`, `Nome / Legenda Z–A`, `Horas no print Maior → Menor / Menor → Maior`, `Favoritas primeiro ♥` e `Editadas recentemente`), além de busca por legenda/horas e filtro de tags.
  - **☑ Edição em Massa**: selecione várias prints (com suporte a `Shift + Clique` e `Selecionar visíveis`) para definir um mesmo nome, numerar em sequência (`Nome #1, #2...`), adicionar prefixo e/ou trocar a categoria de todas de uma só vez.
- **🕸️ Whiteboard Infinita por Jogo (`WHITEBOARD.EXE`)**:
  - Canvas infinito com Pan & Zoom centrado no cursor, desenho livre (caneta, marca-texto, retângulo, círculo e borracha), modo **Tela Cheia**, **Minimapa / Radar** clicável e gaveta lateral de prints do jogo.
  - Marque **pontos exatos (pins)** sobre detalhes dentro das suas prints e interconecte-os com fios curvos ou retos, tracejados, coloridos, com setas direcionais e rótulos explicativos.
  - Cole **Post-its** limpos e diretos conectáveis aos pontos das prints e exporte todo o mapa em **PNG de alta resolução** (`📸 EXPORTAR PNG`).
- **🪪 Card Vertical de Conquista (`SHARE_CARD.EXE`) & Cronômetro de Sessão (`SESSION_TIMER.EXE`)**:
  - Gere um card vertical `9:16` (`1080×1920`) ideal para Stories e Status destacando se zerou ou platinou o jogo, o tempo levado, a nota final, comentário opcional e vitrine de prints favoritas.
  - Cronometre sessões de jogo ao vivo e some automaticamente às horas registradas.
- **📋 Upload por `Ctrl+V` (Área de Transferência) + Fila com Miniaturas**:
  - Cole prints diretamente com `Ctrl+V` na galeria ou direto dentro da Whiteboard do jogo, arraste múltiplos arquivos ou selecione do dispositivo, com compressão automática otimizada.
- **🖼 `VIEWER.EXE` & `ANNOTATE.EXE`**:
  - Edição inline de legenda, tag e horas do print, anotação/desenho direto sobre a print (`ANNOTATE.EXE`), envio com 1 clique para a Whiteboard (`🕸️ WHITEBOARD`), modo **Slideshow** automático e zoom/tela cheia.
- **💾 Modo Local + ☁️ Nuvem Opcional + Backup `.JSON`**:
  - Funciona imediatamente via **IndexedDB** sem precisar configurar nada (incluindo todas as Whiteboards).
  - Conecte seu próprio projeto Firebase para sincronizar PC e celular em tempo real (com **Link Mágico de 1 clique**) ou exporte/importe backups `.json` completos.

---

## 🚀 Como Hospedar no GitHub Pages (Passo a Passo)

1. Crie um repositório no GitHub (ex.: `cloud-prints`).
2. Envie os arquivos desta pasta para a raiz do repositório:
   - `index.html`
   - `styles.css`
   - `app.js`
   - `storage.js`
   - `favicon.svg`
   - `.nojekyll`
3. No GitHub, acesse **Settings → Pages**.
4. Em **Build and deployment → Source**, selecione **Deploy from a branch**, escolha a branch principal (`main`) e a pasta `/ (root)`, depois clique em **Save**.
5. Aguarde cerca de 1 minuto e acesse sua URL `https://SEU-USUARIO.github.io/cloud-prints/`!

---

## ☁️ Como Ativar a Sincronização na Nuvem (Firebase Opcional)

Por padrão, o **Cloud Prints** salva tudo localmente no navegador usando `IndexedDB` (suporta dezenas de prints e whiteboards sem travar). Se quiser sincronizar entre PC e celular:

1. Acesse o [Firebase Console](https://console.firebase.google.com/) e crie um projeto gratuito.
2. Crie um banco **Cloud Firestore** e, na aba **Regras (Rules)**, configure para seu uso de testes/pessoal:
   ```javascript
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /{document=**} {
         allow read, write: if true;
       }
     }
   }
   ```
3. Nas configurações do projeto (**Project Settings → Seus aplicativos → Web `</>`**), copie o bloco `firebaseConfig`.
4. No **Cloud Prints**, clique no botão de status **`MODO LOCAL`** no topo para abrir o `CLOUD_SYNC.EXE`, cole o `firebaseConfig` e clique em **Conectar e Sincronizar Agora**.
5. Use o botão **🔗 Copiar Link Mágico (1 Clique)** para abrir já conectado no seu celular, ou cole suas chaves em `USER_FIREBASE_CONFIG` dentro de `storage.js` antes de publicar no GitHub Pages.

---

## ⌨️ Atalhos Úteis

| Atalho | Onde usar | Ação |
| --- | --- | --- |
| `Ctrl + V` | Galeria ou Whiteboard | Cola imagem da área de transferência (na fila ou direto no quadro) |
| `V` / `C` / `N` | `WHITEBOARD.EXE` | Alterna entre Mover (`V`), Conectar Pontos (`C`) e Nova Nota (`N`) |
| `0` | `WHITEBOARD.EXE` | Centraliza e enquadra todos os cards do quadro |
| `Delete` / `Backspace` | `WHITEBOARD.EXE` | Remove ponto, conexão, nota ou card selecionado do quadro |
| `←` / `→` | `VIEWER.EXE` | Navega entre o print anterior e o próximo |
| `Espaço` | `VIEWER.EXE` | Inicia ou pausa o modo Slideshow automático (3,5s) |
| `F` | `VIEWER.EXE` | Alterna modo Zoom / Tela cheia no visualizador |
| `Esc` | Qualquer janela | Fecha modal, cancela fio em andamento ou sai da tela cheia |
