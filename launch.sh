#!/bin/bash
if [ "$1" = "kill" ]; then
    pkill -f "http.server 9998" && echo "Server stopped." || echo "No server running."
    exit 0
fi
cd "$(dirname "$0")"
nohup python3 -m http.server 9998 --bind 0.0.0.0 &>/dev/null &
echo "Server started at http://localhost:9998 (PID $!)"
