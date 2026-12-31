#!/bin/bash
export HOME=/tmp
export KUBECONFIG=/dev/null

KUBE_TOKEN_FILE="/var/run/secrets/kubernetes.io/serviceaccount/token"
KUBE_CA_FILE="/var/run/secrets/kubernetes.io/serviceaccount/ca.crt"
KUBE_SERVER="https://${KUBERNETES_SERVICE_HOST}:${KUBERNETES_SERVICE_PORT}"

kubectl() {
    command kubectl --kubeconfig=/dev/null --server="$KUBE_SERVER" --certificate-authority="$KUBE_CA_FILE" --token="$(cat "$KUBE_TOKEN_FILE")" "$@"
}

NAMESPACE="${1:-blog-cms}"
PVC="${2:-blog-media}"
WARNING="${3:-80}"
CRITICAL="${4:-90}"

if ! [[ "$WARNING" =~ ^[0-9]+$ && "$CRITICAL" =~ ^[0-9]+$ ]] \
   || [ "$WARNING" -ge "$CRITICAL" ] \
   || [ "$CRITICAL" -gt 100 ]; then
    echo "UNKNOWN - seuils invalides"
    exit 3
fi

PVC_INFO=$(kubectl get pvc "$PVC" -n "$NAMESPACE" \
    -o jsonpath='{.status.phase} {.status.capacity.storage}' 2>/dev/null)

if [ $? -ne 0 ] || [ -z "$PVC_INFO" ]; then
    echo "CRITICAL - PVC $PVC introuvable"
    exit 2
fi

PVC_PHASE=$(echo "$PVC_INFO" | awk '{print $1}')
CAPACITY=$(echo "$PVC_INFO" | awk '{print $2}')

if [ "$PVC_PHASE" != "Bound" ]; then
    echo "CRITICAL - PVC $PVC non disponible : $PVC_PHASE"
    exit 2
fi

CAPACITY_BYTES=$(awk -v value="$CAPACITY" 'BEGIN {
    if (value ~ /^[0-9]+$/) {
        print value
    } else if (value ~ /^[0-9]+Ki$/) {
        sub(/Ki$/, "", value); print value * 1024
    } else if (value ~ /^[0-9]+Mi$/) {
        sub(/Mi$/, "", value); print value * 1048576
    } else if (value ~ /^[0-9]+Gi$/) {
        sub(/Gi$/, "", value); print value * 1073741824
    } else {
        exit 1
    }
}')

if [ $? -ne 0 ] || [ -z "$CAPACITY_BYTES" ] || [ "$CAPACITY_BYTES" -le 0 ]; then
    echo "UNKNOWN - capacite PVC illisible : $CAPACITY"
    exit 3
fi

POD=$(kubectl get pods -n "$NAMESPACE" \
    -l app=blog-backend \
    -o jsonpath='{.items[0].metadata.name}' 2>/dev/null)

if [ $? -ne 0 ] || [ -z "$POD" ]; then
    echo "CRITICAL - aucun pod backend disponible"
    exit 2
fi

USED_BYTES=$(kubectl exec -n "$NAMESPACE" "$POD" -- \
    du -sb /app/uploads 2>/dev/null | awk 'NR==1 {print $1}')

if ! [[ "$USED_BYTES" =~ ^[0-9]+$ ]]; then
    echo "UNKNOWN - impossible de mesurer le volume $PVC"
    exit 3
fi

PERCENT=$(awk -v used="$USED_BYTES" -v capacity="$CAPACITY_BYTES" \
    'BEGIN {printf "%.2f", (used / capacity) * 100}')

WARNING_BYTES=$((CAPACITY_BYTES * WARNING / 100))
CRITICAL_BYTES=$((CAPACITY_BYTES * CRITICAL / 100))

if [ "$USED_BYTES" -ge "$CRITICAL_BYTES" ]; then
    echo "CRITICAL - PVC $PVC utilise a ${PERCENT}% (${USED_BYTES}/${CAPACITY_BYTES} octets) | used=${USED_BYTES}B;${WARNING_BYTES};${CRITICAL_BYTES};0;${CAPACITY_BYTES}"
    exit 2
elif [ "$USED_BYTES" -ge "$WARNING_BYTES" ]; then
    echo "WARNING - PVC $PVC utilise a ${PERCENT}% (${USED_BYTES}/${CAPACITY_BYTES} octets) | used=${USED_BYTES}B;${WARNING_BYTES};${CRITICAL_BYTES};0;${CAPACITY_BYTES}"
    exit 1
else
    echo "OK - PVC $PVC utilise a ${PERCENT}% (${USED_BYTES}/${CAPACITY_BYTES} octets) | used=${USED_BYTES}B;${WARNING_BYTES};${CRITICAL_BYTES};0;${CAPACITY_BYTES}"
    exit 0
fi
