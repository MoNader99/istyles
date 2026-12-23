#!/bin/bash
# Local AI service (loopback only). Usage: scripts/ai.sh start|stop|restart|status
# Try-on peaks ~7.5 GB unified memory: avoid running it alongside an emulator/simulator on 16 GB.
set -euo pipefail
R="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; PID="$R/.local/ai.pid"
case "${1:-status}" in
  start)
    curl -sf 127.0.0.1:8100/health >/dev/null && { echo "already running"; exit 0; }
    RENDER_WORKER_TOKEN="$(cat "$R/.local/render-worker.token" 2>/dev/null || true)"; export RENDER_WORKER_TOKEN
    cd "$R/services/ai" && TRYON_DTYPE="${TRYON_DTYPE:-bf16}" PYTORCH_ENABLE_MPS_FALLBACK=1 MPLCONFIGDIR="$R/.local/mpl" \
      nohup .venv/bin/uvicorn istyles_ai.server:app --host 127.0.0.1 --port 8100 >> "$R/.local/ai.log" 2>&1 & echo $! > "$PID"
    for i in $(seq 30); do curl -sf 127.0.0.1:8100/health && echo && exit 0; sleep 1; done; echo "failed, see .local/ai.log"; exit 1 ;;
  stop) [ -f "$PID" ] && kill "$(cat "$PID")" 2>/dev/null; rm -f "$PID"
    # the recorded PID can be a wrapper shell: also stop the listener on 8100 if it is this service
    for p in $(lsof -ti tcp:8100 -sTCP:LISTEN 2>/dev/null); do
      ps -o command= -p "$p" | grep -q "istyles_ai.server:app" && kill "$p"
    done
    for i in $(seq 20); do curl -sf 127.0.0.1:8100/health >/dev/null || break; sleep 1; done
    curl -sf 127.0.0.1:8100/health >/dev/null && echo "still running (not started by this script?)" || echo stopped ;;
  restart) "$0" stop; exec "$0" start ;;
  status) curl -sf 127.0.0.1:8100/health || echo "not running" ;;
esac
