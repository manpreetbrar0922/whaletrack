#!/bin/bash
# WhaleTrack Twitter Alert Bot — start script
# Keys live in .env, which is never committed

DIR="$(cd "$(dirname "$0")" && pwd)"
set -a
eval "$(grep '^TWITTER_' "$DIR/.env")"
set +a

node "$DIR/whale_alert_twitter.cjs"
