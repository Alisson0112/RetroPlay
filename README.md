# AC Retro Games — v0.3

Plataforma pública e gratuita de jogos retrô no navegador (SNES e PS1), com catálogo online e **painel administrativo**.
Stack 100% Cloudflare: **Worker** (API + interface) · **D1** (banco único) · **R2** (ROMs autorizadas e capas).

> Protótipo. SNES é o alvo principal; PS1 está em **beta**; PS2 **não** é funcional e o sistema impede publicá-lo.

## O que há de novo na v0.3

- Painel `/admin.html` (funciona no celular): login, cadastro, edição e exclusão de jogos, categorias e log de atividade.
- Upload de capas e de ROMs para o R2. ROMs grandes (PS1) são enviadas em partes de 10 MB, 3 em paralelo, com nova tentativa automática.
- Publicação automática: um jogo publicado aparece no catálogo na hora. Só dá para publicar com ROM associada, licença declarada e console suportado.
- Catálogo público com busca, filtro por console e categoria, paginação, favoritos e "Continuar jogando" (salvos no navegador).
- "Jogar agora" entrega a ROM por **URL assinada e temporária** (30 min) com suporte a `Range`. A chave do R2 nunca aparece na API pública.
- Navegação por setas / controle remoto (Android TV) e foco bem visível.
- Upload local mantido: o arquivo é lido só no navegador e nunca é enviado ao servidor. Aceita BIOS opcional do próprio usuário (PS1).

## Arquitetura

```
Navegador ──► Worker "ac-retro-games"
               ├─ public/*        → Workers Static Assets (CDN, sem custo de invocação)
               ├─ /api/*          → API pública + /api/admin/* (sessão)
               └─ /files/*        → capas (cache imutável) e ROMs (URL assinada + Range)
                      │
                      ├─ D1  (metadados: consoles, categories, games, game_assets, audit_log, login_attempts)
                      └─ R2  (covers/<gameId>/<uuid>.ext, roms/<gameId>/<uuid>.ext)
```

**Por que um Worker com Static Assets em vez de Pages + Worker separados?** É o caminho que a Cloudflare recomenda hoje para projetos novos. Interface e API ficam na mesma origem, então não há CORS para configurar, o cookie de sessão pode ser `SameSite=Strict` e o deploy é um único comando. As páginas estáticas continuam vindo direto do CDN, só `/api/*` e `/files/*` executam código.

### Segurança

- Senha do admin guardada só como hash **PBKDF2-SHA256** (100 mil iterações, o máximo permitido nos Workers), num *secret*.
- Sessão em cookie `__Host-` com `HttpOnly`, `Secure` e `SameSite=Strict`, assinada com HMAC e válida por 8 h.
- Mutações administrativas exigem `Origin` igual ao do site (defesa extra contra CSRF).
- Login bloqueado por 15 min após 5 erros por IP. Todas as ações administrativas ficam em `audit_log`.
- Validação no servidor de todos os campos, extensões por console, tamanho máximo de capa e ROM, chaves do R2 geradas pelo servidor.
- CSP restritiva no site e no painel. Só `play.html` libera o CDN do EmulatorJS e WebAssembly.
- Exclusão de jogo remove também os arquivos do R2.

## Deploy (passo a passo)

Requisitos: Node 20+ e conta Cloudflare.

```bash
npm install
npx wrangler login

# 1) Banco D1 → copie o database_id mostrado para o wrangler.jsonc
npx wrangler d1 create ac_retro_games

# 2) Bucket R2
npx wrangler r2 bucket create ac-retro-games-files

# 3) Tabelas
npm run db:migrate:remote

# 4) Segredos (gera hash da senha + SESSION_SECRET)
npm run hash-password
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET

# 5) Publicar
npm run deploy
```

Depois abra `https://<seu-worker>.workers.dev/admin.html`. O usuário é `admin` (altere `ADMIN_USER` no `wrangler.jsonc`).

**Camada extra recomendada:** proteja `/admin.html` e `/api/admin/*` com **Cloudflare Access** (Zero Trust, gratuito para poucos usuários). O login do app continua funcionando por baixo.

### Desenvolvimento local

```bash
cp .dev.vars.example .dev.vars   # cole os valores do "npm run hash-password" (entre aspas simples)
npm run db:migrate:local
npm run dev                      # http://127.0.0.1:8787
npm test                         # testes unitários
ADMIN_PASS='sua-senha' bash scripts/smoke-test.sh   # teste ponta a ponta (27 verificações)
```

## Como cadastrar um jogo

1. **+ Novo jogo** → título, console, licença e fonte da autorização → **Salvar** (fica como rascunho).
2. Envie a **capa** (JPG/PNG/WEBP/AVIF, até 5 MB) e a **ROM**.
   - SNES: `.sfc`, `.smc`, `.zip`.
   - PS1: prefira **um único** `.chd` ou `.pbp`, ou um `.zip` com BIN+CUE.
3. Mude o status para **Publicado** e salve.

Também dá para usar uma **URL externa HTTPS** no lugar do upload. Nesse caso o servidor de origem precisa liberar CORS para o seu domínio.

## Regras de conteúdo

Hospede apenas ROMs **homebrew, de domínio público ou com distribuição autorizada**, e registre a fonte da autorização no cadastro. **Nunca** hospede BIOS. Quando um jogo de PS1 exigir BIOS, o próprio usuário pode carregar a dele no modo "arquivo local".

## API

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/consoles`, `/api/categories` | público |
| GET | `/api/games?console=&category=&q=&page=&size=` | público |
| GET | `/api/games/:id-ou-slug` | público |
| POST | `/api/games/:id/play` | público → `{ emulator: { core, romUrl } }` |
| GET | `/files/rom/:id/:nome?exp=&sig=` | URL assinada |
| GET | `/files/cover/:gameId/:arquivo` | público |
| POST | `/api/admin/login` · `/logout` · GET `/me` | — |
| GET/POST | `/api/admin/games` | admin |
| GET/PUT/DELETE | `/api/admin/games/:id` | admin |
| PUT | `/api/admin/games/:id/cover` · DELETE `/rom` | admin |
| POST/PUT | `/api/admin/uploads/rom/{start,part,complete,abort}` | admin |
| POST/DELETE | `/api/admin/categories[/:id]` | admin |
| GET | `/api/admin/audit` | admin |

## Limitações conhecidas e próximos passos

- O EmulatorJS é carregado do CDN oficial (`cdn.emulatorjs.org/stable`). Para não depender dele, baixe uma *release* e sirva de `public/emulatorjs/` (troque `EJS_DATA` em `public/assets/play.js`).
- A tabela `game_assets` está reservada para BIN/CUE em vários arquivos. Por enquanto use `.chd`, `.pbp` ou `.zip`.
- Ainda falta testar com jogos homebrew reais em Android, PC e Android TV, avaliar o PS2 e decidir sobre migrar a interface para React + Vite (hoje ela é JS puro, sem etapa de build, mais leve para TV).
