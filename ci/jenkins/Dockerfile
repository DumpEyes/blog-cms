# Jenkins pour le mini-projet : Docker (client) + kubectl
FROM jenkins/jenkins:lts-jdk21

USER root

# Client Docker récent, copié depuis l'image officielle docker:cli
# (Docker Desktop 29 refuse les clients Docker trop anciens)
COPY --from=docker:cli /usr/local/bin/docker /usr/local/bin/docker

# kubectl, installé comme au TP4
RUN curl -fsSLo /usr/local/bin/kubectl \
      "https://dl.k8s.io/release/$(curl -fsSL https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" \
 && chmod +x /usr/local/bin/kubectl

# Limiter la mémoire de Jenkins : la machine est partagée avec Minikube
ENV JAVA_OPTS="-Xmx512m"
