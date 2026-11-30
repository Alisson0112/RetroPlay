#!/usr/bin/env bash
# Teste de fumaça ponta a ponta contra um Worker rodando (local: npm run dev).
# Uso: BASE=http://127.0.0.1:8787 ADMIN_PASS='sua-senha' bash scripts/smoke-test.sh
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8787}"
USER_="${ADMIN_USER:-admin}"
PASS="${ADMIN_PASS:?defina ADMIN_PASS}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
pass() { echo "  ✔ $1"; }
fail() { echo "  ✘ $1"; exit 1; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
H_ORIGIN=(-H "Origin: $BASE")

echo "1. Público"
curl -sf "$BASE/api/consoles" | grep -q '"snes"' && pass "consoles"
curl -sf "$BASE/api/games" | grep -q '"total":0' && pass "catálogo vazio"

echo "2. Segurança"
[ "$(code "$BASE/api/admin/games")" = 401 ] && pass "admin sem sessão → 401"
[ "$(code -X POST "$BASE/api/admin/login" -H 'Content-Type: application/json' -d '{}')" = 403 ] && pass "sem Origin → 403"
[ "$(code -X POST "$BASE/api/admin/login" "${H_ORIGIN[@]}" -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{}')" = 403 ] && pass "origem estranha → 403"
[ "$(code -X POST "$BASE/api/admin/login" "${H_ORIGIN[@]}" -H 'Content-Type: application/json' -d '{"username":"admin","password":"errada"}')" = 401 ] && pass "senha errada → 401"

echo "3. Login"
COOKIE=$(curl -s -D - -o /dev/null -X POST "$BASE/api/admin/login" "${H_ORIGIN[@]}" -H 'Content-Type: application/json' \
  -d "{\"username\":\"$USER_\",\"password\":\"$PASS\"}" | grep -i '^set-cookie' | sed -E 's/^[^:]+: ([^;]+).*/\1/' | tr -d '\r')
[ -n "$COOKIE" ] && pass "cookie de sessão recebido" || fail "login falhou"
A=(-H "Cookie: $COOKIE" "${H_ORIGIN[@]}")

echo "4. CRUD"
GAME=$(curl -sf -X POST "$BASE/api/admin/games" "${A[@]}" -H 'Content-Type: application/json' \
  -d '{"title":"Demo Homebrew Teste","console_id":"snes","license_type":"homebrew","license_notes":"teste","year":2024}')
ID=$(echo "$GAME" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).game.id))')
pass "jogo criado ($ID)"
[ "$(code -X PUT "$BASE/api/admin/games/$ID" "${A[@]}" -H 'Content-Type: application/json' -d '{"status":"published"}')" = 400 ] && pass "publicar sem ROM → 400"
[ "$(code -X POST "$BASE/api/admin/games" "${A[@]}" -H 'Content-Type: application/json' -d '{"title":"X","console_id":"ps2","license_type":"homebrew","status":"published"}')" = 400 ] && pass "publicar PS2 → 400"

echo "5. Upload de capa e ROM multipart (~23 MB, 3 partes)"
printf '\x89PNG\r\n\x1a\n' > "$TMP/c.png"; head -c 2000 /dev/urandom >> "$TMP/c.png"
curl -sf -X PUT "$BASE/api/admin/games/$ID/cover" "${A[@]}" -H 'Content-Type: image/png' --data-binary @"$TMP/c.png" | grep -q '"cover":"/files/cover/' && pass "capa"
head -c 24000000 /dev/urandom > "$TMP/rom.sfc"
SIZE=$(stat -c %s "$TMP/rom.sfc")
START=$(curl -sf -X POST "$BASE/api/admin/uploads/rom/start" "${A[@]}" -H 'Content-Type: application/json' -d "{\"gameId\":\"$ID\",\"filename\":\"demo.sfc\",\"size\":$SIZE}")
read -r KEY UPID PSIZE NPARTS < <(echo "$START" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.key,j.uploadId,j.partSize,j.parts)})')
split -b "$PSIZE" -d -a 3 "$TMP/rom.sfc" "$TMP/part."
PARTS="["
i=1
for f in "$TMP"/part.*; do
  R=$(curl -sf -X PUT "$BASE/api/admin/uploads/rom/part?key=$KEY&uploadId=$(node -e "console.log(encodeURIComponent(process.argv[1]))" "$UPID")&part=$i" "${A[@]}" -H 'Content-Type: application/octet-stream' --data-binary @"$f")
  PARTS="$PARTS$R,"; i=$((i+1))
done
PARTS="${PARTS%,}]"
[ $((i-1)) = "$NPARTS" ] && pass "$NPARTS partes enviadas"
curl -sf -X POST "$BASE/api/admin/uploads/rom/complete" "${A[@]}" -H 'Content-Type: application/json' \
  -d "{\"gameId\":\"$ID\",\"key\":\"$KEY\",\"uploadId\":\"$UPID\",\"filename\":\"demo.sfc\",\"parts\":$PARTS}" | grep -q "\"rom_size\":$SIZE" && pass "upload concluído com tamanho correto"

echo "6. Publicar e jogar"
curl -sf -X PUT "$BASE/api/admin/games/$ID" "${A[@]}" -H 'Content-Type: application/json' -d '{"status":"published"}' >/dev/null && pass "publicado"
curl -sf "$BASE/api/games?q=homebrew" | grep -q 'Demo Homebrew Teste' && pass "aparece na busca pública"
curl -sf "$BASE/api/games" | grep -q 'rom_key' && fail "rom_key vazou na API pública" || pass "rom_key não exposto"
PLAY=$(curl -sf -X POST "$BASE/api/games/$ID/play")
ROMURL=$(echo "$PLAY" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).emulator.romUrl))')
echo "$PLAY" | grep -q '"core":"snes9x"' && pass "core snes9x"
curl -sf "$ROMURL" -o "$TMP/down.sfc" && cmp -s "$TMP/rom.sfc" "$TMP/down.sfc" && pass "ROM baixada idêntica (byte a byte)"
[ "$(curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-99' "$ROMURL")" = 206 ] && pass "Range → 206"
[ "$(code "${ROMURL/sig=/sig=x}")" = 403 ] && pass "assinatura adulterada → 403"
COVER=$(curl -sf "$BASE/api/games/$ID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).game.cover))')
[ "$(code "$BASE$COVER")" = 200 ] && pass "capa pública"

echo "7. Exclusão"
[ "$(code -X DELETE "$BASE/api/admin/games/$ID" "${A[@]}")" = 200 ] && pass "jogo excluído"
[ "$(code "$ROMURL")" = 404 ] && pass "ROM indisponível após exclusão"
[ "$(code "$BASE$COVER")" = 404 ] && pass "capa removida do R2"

echo "Tudo certo ✅"
