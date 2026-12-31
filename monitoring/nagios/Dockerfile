FROM jasonrivers/nagios:latest

USER root

ARG KUBECTL_VERSION=v1.37.0

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && curl -fsSLo /usr/local/bin/kubectl \
       "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/amd64/kubectl" \
    && chmod 0755 /usr/local/bin/kubectl \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

COPY plugins/ /opt/Custom-Nagios-Plugins/
COPY config/commands.cfg /opt/nagios/etc/conf.d/blog-commands.cfg
COPY config/blog-cms.cfg /opt/nagios/etc/conf.d/blog-cms.cfg

RUN chmod 0755 /opt/Custom-Nagios-Plugins/*.sh \
    && chmod 0644 /opt/nagios/etc/conf.d/blog-commands.cfg \
    /opt/nagios/etc/conf.d/blog-cms.cfg
