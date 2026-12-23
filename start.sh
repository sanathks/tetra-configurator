#!/bin/sh
# Serves this folder on this computer only. The port is fixed because the browser remembers
# the keyboard permission per address: another port or "localhost" would ask again.
cd "$(dirname "$0")" || exit 1
port=8137
if ! python3 -c "import socket; s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', $port))" 2>/dev/null; then
    echo "Cannot use port $port (or python3 is missing). Is the configurator already running? Try http://127.0.0.1:$port" >&2
    exit 1
fi
echo "Tetra configurator: http://127.0.0.1:$port   (open it in Chrome or Chromium; Ctrl+C stops it)"
exec python3 -m http.server "$port" --bind 127.0.0.1
