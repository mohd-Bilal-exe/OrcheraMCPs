#!/bin/sh
set -eu
umask 077

state=/app/auth-state
if [ "${1:-serve}" = secrets ]; then
    for name in postgres-password signing-secret introspection-secret; do
        if [ ! -s "$state/$name" ]; then
            temporary=$(mktemp "$state/.secret.XXXXXX")
            openssl rand -hex 32 > "$temporary"
            ln "$temporary" "$state/$name" 2>/dev/null || test -s "$state/$name"
            rm -f "$temporary"
        fi
    done
    exit 0
fi

export AUTH_PROOF_SECRET="$(cat "$state/signing-secret")"
export AUTH_PROOF_INTROSPECTION_SECRET="$(cat "$state/introspection-secret")"
export AUTH_STUDIO_REHEARSAL_DATABASE_URL="postgresql://orchera:$(cat "$state/postgres-password")@postgres:5432/orchera_studio_rehearsal"
export AUTH_PROOF_DATABASE_URL="$AUTH_STUDIO_REHEARSAL_DATABASE_URL?schema=orchera_auth"

if [ "${1:-serve}" = setup ]; then
    DATABASE_URL="$AUTH_STUDIO_REHEARSAL_DATABASE_URL" pnpm db:deploy
    node backend/node_modules/prisma/build/index.js migrate deploy --config backend/proofs/auth/prisma.config.ts
fi
exec node backend/proofs/auth/run.ts "$@"
