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
- **🔎 Toolbar Inteligente da Biblioteca**:
  - Busca instantânea por nome ou plataforma, filtros rápidos por chips (`Todos`, `♥ Favoritos`, `🎮 Jogando`, `🏆 Zerados`, `💎 100%`, `⏸ Pausados`, `📌 Backlog`) e ordenação (`Recentes`, `Mais Horas Jogadas`, `Mais Prints`, `Melhor Nota`, `Nome A–Z`).
- **📋 Upload por `Ctrl+V` (Área de Transferência) + Fila com Miniaturas**:
  - Cole prints diretamente com `Ctrl+V` na página do jogo, arraste múltiplos arquivos ou selecione do dispositivo, com pré-visualização das miniaturas e compressão automática otimizada.
- **🖼 `VIEWER.EXE` Avançado**:
  - Edição inline de legenda, tag e horas do print, botão de favoritar (`♥`), modo **Slideshow** automático (`▶ SLIDESHOW`, atalho `Espaço`), zoom/tela cheia (`F`) e navegação por teclado (`←`, `→`, `Esc`).
- **💾 Modo Local + ☁️ Nuvem Opcional + Backup `.JSON`**:
  - Funciona imediatamente via **IndexedDB** sem precisar configurar nada.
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

> **Versão em Arquivo Único (Opcional):**
> Caso prefira distribuir ou abrir tudo em um único arquivo HTML autocontido (`cloud-prints-unico.html`), execute:
> ```bash
> node scripts/build-single.mjs
> ```

---

## ☁️ Como Ativar a Sincronização na Nuvem (Firebase Opcional)

Por padrão, o **Cloud Prints** salva tudo localmente no navegador usando `IndexedDB` (suporta dezenas de prints sem travar). Se quiser sincronizar entre PC e celular:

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
| `Ctrl + V` | Página do Jogo | Cola imagem da área de transferência direto na fila de upload |
| `←` / `→` | `VIEWER.EXE` | Navega entre o print anterior e o próximo |
| `Espaço` | `VIEWER.EXE` | Inicia ou pausa o modo Slideshow automático (3,5s) |
| `F` | `VIEWER.EXE` | Alterna modo Zoom / Tela cheia no visualizador |
| `Esc` | Qualquer janela | Fecha o modal aberto (ou cancela a edição inline) |
