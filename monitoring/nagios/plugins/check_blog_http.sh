#!/bin/bash

URL="${1:-http://blog-frontend.blog-cms.svc.cluster.local/}"
MAX_TIME="${2:-5}"

if ! [[ "$MAX_TIME" =~ ^[0-9]+$ ]]; then
    echo "UNKNOWN - délai invalide"
    exit 3
fi

RESULT=$(curl -sS -L -o /dev/null \
    -w '%{http_code} %{time_total}' \
    --connect-timeout 3 \
    --max-time "$MAX_TIME" \
    "$URL" 2>/dev/null)

if [ $? -ne 0 ] || [ -z "$RESULT" ]; then
    echo "CRITICAL - site inaccessible : $URL"
    exit 2
fi

HTTP_CODE=$(echo "$RESULT" | awk '{print $1}')
RESPONSE_TIME=$(echo "$RESULT" | awk '{print $2}')

if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 400 ]; then
    echo "OK - HTTP $HTTP_CODE - ${RESPONSE_TIME}s | response_time=${RESPONSE_TIME}s"
    exit 0
elif [ "$HTTP_CODE" -ge 400 ] && [ "$HTTP_CODE" -lt 500 ]; then
    echo "WARNING - HTTP $HTTP_CODE - $URL"
    exit 1
else
    echo "CRITICAL - HTTP $HTTP_CODE - $URL"
    exit 2
fi
