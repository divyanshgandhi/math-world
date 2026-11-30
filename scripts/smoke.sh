#!/bin/sh
# Smoke test for a running Math World server. Needs only sh and curl.
#
#   BASE_URL=http://localhost:3532 sh scripts/smoke.sh
#   BASE_URL=https://my-preview.vercel.app ADMIN_TOKEN=... sh scripts/smoke.sh
#
# Optional:
#   ADMIN_TOKEN      the server's admin token: also checks that /admin works. Never printed.
#   ADMIN_OFF=1      the server has no ADMIN_TOKEN: checks that /admin answers 404.
#   SMOKE_DB_EXEC    a command that reads SQL on stdin and prints plain rows, for the database checks, e.g.
#                    'docker exec -i some-postgres psql -U postgres -tA'   or   'psql "$DATABASE_URL" -tA'
#
# It makes one cadet called "Smoke Test" and a few events. Events are append-only, so point it at a
# preview or throwaway database, not at the one real children use.

BASE_URL="${BASE_URL:-http://localhost:3500}"
BASE_URL="${BASE_URL%/}"
JAR="$(mktemp)"
BODY="$(mktemp)"
HDRS="$(mktemp)"
trap 'rm -f "$JAR" "$BODY" "$HDRS"' EXIT
RUN="smoke-$(date +%s)-$$"
FAILS=0

pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
skip() { printf 'SKIP  %s\n' "$1"; }

# req METHOD PATH [curl args...]  ->  sets CODE, leaves body in $BODY and headers in $HDRS
req() {
  m="$1"; p="$2"; shift 2
  CODE="$(curl -sS -m 60 -X "$m" -D "$HDRS" -o "$BODY" -w '%{http_code}' -b "$JAR" -c "$JAR" "$@" "$BASE_URL$p")" || CODE=000
}
has() { grep -q -- "$1" "$BODY"; }
header_has() { grep -qi -- "$1" "$HDRS"; }
expect() { # expect CODE "label"
  if [ "$CODE" = "$1" ]; then pass "$2 ($CODE)"; else fail "$2 (wanted $1, got $CODE)"; fi
}

echo "Smoke test against $BASE_URL"

# 1. Health
req GET /api/health
expect 200 "health"
has '"ok":true' && has '"db":"ok"' && pass "health says db ok" || fail "health body"
has '"baked":' && pass "health reports baked voice count" || fail "health voice count"
header_has 'cache-control: no-store' && pass "health is no-store" || fail "health cache header"

# 2. Home page, headers, robots
req GET /
expect 200 "home page"
for h in 'content-security-policy:' 'x-content-type-options: nosniff' 'x-frame-options: deny' 'referrer-policy: strict-origin' 'permissions-policy:'; do
  header_has "$h" && pass "header $h" || fail "missing header $h"
done
req GET /robots.txt
has 'Disallow: /admin' && has 'Disallow: /api' && pass "robots disallows /admin and /api" || fail "robots.txt"

# 3. No cookie means no writes
req POST /api/events -H 'content-type: application/json' -H 'x-cadet-id: 00000000-0000-4000-8000-000000000000' -d '{}'
expect 401 "events without a cookie"
req GET '/api/voice?text=Try%20again%2C%20or%20tap%20Show%20me%20how.'
expect 401 "voice without a cookie"

# 4. Create a cadet
req POST /api/player -H 'content-type: application/json' -d '{"name":"Smoke Test"}'
expect 201 "create cadet"
PID="$(sed -n 's/.*"player":{"id":"\([0-9a-f-]*\)".*/\1/p' "$BODY")"
[ -n "$PID" ] && pass "got a cadet id" || fail "no cadet id in response"

# 5. Post a batch of events, then reload
EV() { printf '{"type":"attempt","clientId":"%s-%s","payload":{"a":6,"b":7,"guess":%s,"attempts":1,"usedLesson":false,"latencyMs":1800,"isTransfer":false,"mode":"adaptive","inputMode":"typed"}}' "$RUN" "$1" "$2"; }
BATCH="{\"events\":[$(EV 1 42),$(EV 2 41),$(EV 3 42)]}"
req POST /api/events -H 'content-type: application/json' -H "x-cadet-id: $PID" -d "$BATCH"
expect 200 "post 3 events"
req POST /api/events -H 'content-type: application/json' -H "x-cadet-id: $PID" -d "$BATCH"
expect 200 "post the same 3 again"
req GET /api/player
expect 200 "reload player"
N="$(grep -o "\"clientId\":\"$RUN-" "$BODY" | wc -l | tr -d ' ')"
[ "$N" = "3" ] && pass "reload shows exactly 3 events (repeat was ignored)" || fail "reload shows $N events, wanted 3"
has '"correct":false' && has '"correct":true' && pass "server worked out right and wrong itself" || fail "correct flags"
req POST /api/events -H 'content-type: application/json' -H 'x-cadet-id: 11111111-1111-4111-8111-111111111111' -d "$(EV 9 42)"
expect 409 "events for another cadet are refused"

# 6. Database checks (only with SMOKE_DB_EXEC)
if [ -n "$SMOKE_DB_EXEC" ]; then
  q() { printf '%s\n' "$1" | sh -c "$SMOKE_DB_EXEC" 2>&1; }
  OUT="$(q "UPDATE events SET type = 'x' WHERE player_id = '$PID';")"
  case "$OUT" in *append-only*) pass "UPDATE on events is rejected";; *) fail "UPDATE on events was not rejected: $OUT";; esac
  OUT="$(q "DELETE FROM events WHERE player_id = '$PID';")"
  case "$OUT" in *append-only*) pass "DELETE on events is rejected";; *) fail "DELETE on events was not rejected: $OUT";; esac
  OUT="$(q "TRUNCATE events;")"
  case "$OUT" in *append-only*) pass "TRUNCATE on events is rejected";; *) fail "TRUNCATE on events was not rejected: $OUT";; esac
  OUT="$(q "SELECT string_agg(relname || '=' || relrowsecurity::text, ',' ORDER BY relname) FROM pg_class WHERE relname IN ('players','events','schema_version') AND relkind = 'r';")"
  [ "$OUT" = "events=true,players=true,schema_version=true" ] && pass "row level security is on for all three tables" || fail "RLS state: $OUT"
  OUT="$(q "SELECT count(*) FROM schema_version;")"
  [ "$OUT" = "1" ] && pass "schema_version holds one row" || fail "schema_version rows: $OUT"
else
  skip "database checks (set SMOKE_DB_EXEC to run them)"
fi

# 7. Voice with a cookie. 200 is a spoken line (Mac or hosted voice). 503 means no voice answered: the game shows captions.
# 429 is the rate limit. A line the game cannot say must be refused with 400.
req GET '/api/voice?text=Let%27s%20walk%20through%20this%20trick%20together.'
case "$CODE" in
  200) pass "voice with a cookie (200, audio returned)";;
  429|503) printf 'WARN  voice with a cookie answered %s (no voice backend answered; see docs/VOICE.md)\n' "$CODE";;
  *) fail "voice with a cookie (got $CODE)";;
esac
req GET '/api/voice?text=Say%20anything%20you%20like'
expect 400 "voice refuses a line the game never says"

# 8. Admin
if [ -n "$ADMIN_TOKEN" ]; then
  req GET /admin
  expect 200 "admin page with a token set"
  has 'noindex' && pass "admin page is noindex" || fail "admin noindex"
  req GET /api/admin/overview
  expect 401 "admin overview without login"
  req POST /api/admin/login -H 'content-type: application/json' -d '{"token":"wrong-token-wrong-token"}'
  expect 401 "admin login with a wrong token"
  req POST /api/admin/login -H 'content-type: application/json' -d "{\"token\":\"$ADMIN_TOKEN\"}"
  expect 200 "admin login"
  req GET /api/admin/overview
  expect 200 "admin overview after login"
elif [ "$ADMIN_OFF" = "1" ]; then
  req GET /admin
  expect 404 "admin page with no token set"
  req GET /api/admin/overview
  expect 404 "admin overview with no token set"
else
  skip "admin checks (set ADMIN_TOKEN, or ADMIN_OFF=1)"
fi

echo
if [ "$FAILS" -eq 0 ]; then echo "All checks passed."; else echo "$FAILS check(s) failed."; exit 1; fi
