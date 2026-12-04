#!/data/data/com.termux/files/usr/bin/bash
# Phuong an B: Toi gian dien thoai (chi chay omniroute + cloudflared, khong can Python/FastAPI)
# Watchdog 60s tu dong khoi dong lai tien trinh & dong bo Cloudflare Quick Tunnel URL ve web server.

SYNC_URL="${SYNC_URL:-https://<your-vercel-domain>/api/settings/ai-tunnel-url}"
TUNNEL_SECRET="${AI_TUNNEL_SECRET:-}"
OMNIROUTE_PORT="${OMNIROUTE_PORT:-20128}"
LOG_DIR="$HOME/logs"
CLOUDFLARE_LOG="$LOG_DIR/cloudflared.log"

if [ -z "$TUNNEL_SECRET" ]; then
    echo "[ERROR] Thieu bien moi truong AI_TUNNEL_SECRET. Hay tao ma trong /admin/ai-config va export AI_TUNNEL_SECRET trước khi chay."
    exit 1
fi

mkdir -p "$LOG_DIR"

start_omniroute() {
    if ! pgrep -f "omniroute" > /dev/null 2>&1; then
        echo "[$(date '+%H:%M:%S')] Dang khoi dong OmniRoute cong $OMNIROUTE_PORT..."
        nohup omniroute > "$LOG_DIR/omniroute.log" 2>&1 &
        sleep 3
    fi
}

sync_tunnel_url() {
    local new_url="$1"
    if [ -z "$new_url" ]; then
        return 1
    fi

    echo "[$(date '+%H:%M:%S')] Dang dong bo URL len server: $new_url"
    local resp
    resp=$(curl -sS -w "\nHTTP:%{http_code}" -X POST "$SYNC_URL" \
        -H "Content-Type: application/json" \
        -H "X-Tunnel-Secret: $TUNNEL_SECRET" \
        -d "{\"url\": \"$new_url\"}")
    echo "[$(date '+%H:%M:%S')] Server phan hoi: $resp"
}

start_and_sync_tunnel() {
    pkill -f "cloudflared tunnel" 2>/dev/null || true
    sleep 1
    rm -f "$CLOUDFLARE_LOG"
    echo "[$(date '+%H:%M:%S')] Dang mo Cloudflare Quick Tunnel toi http://127.0.0.1:$OMNIROUTE_PORT..."
    nohup cloudflared tunnel --url "http://127.0.0.1:$OMNIROUTE_PORT" > "$CLOUDFLARE_LOG" 2>&1 &

    local new_url=""
    for _ in $(seq 1 15); do
        sleep 2
        if [ -f "$CLOUDFLARE_LOG" ]; then
            new_url=$(grep -oE "https://[a-zA-Z0-9-]+\.trycloudflare\.com" "$CLOUDFLARE_LOG" | head -n 1)
            if [ -n "$new_url" ]; then
                break
            fi
        fi
    done

    if [ -n "$new_url" ]; then
        sync_tunnel_url "$new_url"
    else
        echo "[$(date '+%H:%M:%S')] [WARN] Chua lay duoc URL trycloudflare.com sau 30s, se thu lai o chu ky watchdog sau."
    fi
}

# Bat giu wake-lock neu termux-wake-lock co san de tranh he dieu hanh ngu dong
if command -v termux-wake-lock > /dev/null 2>&1; then
    termux-wake-lock || true
fi

start_omniroute
start_and_sync_tunnel

# Watchdog loop 60s
while true; do
    sleep 60
    start_omniroute
    if ! pgrep -f "cloudflared tunnel" > /dev/null 2>&1; then
        echo "[$(date '+%H:%M:%S')] [WATCHDOG] cloudflared bi ngat, dang khoi dong lai..."
        start_and_sync_tunnel
    fi
done
