# Local Jenkins for the GovCloud CI/CD pipelines: the controller. It runs no builds (numExecutors 0, B5 §4); the
# agents use agent/Dockerfile. The JDK 17, Maven and Node below are the same toolchain the agent image has.

# Pinned toolchain sources (multi-arch, so this builds on Apple Silicon and x86).
FROM eclipse-temurin:17-jdk AS jdk17
# 3.9.11: inside mule-maven-plugin's supported range and below the 3.9.12 parallel-put change (F11).
FROM maven:3.9.11-eclipse-temurin-17 AS maven
# Node 24 LTS, pinned to the patch release (security fix) for the migration-assistant CLI.
FROM node:24.22.1-bookworm-slim AS node

FROM jenkins/jenkins:lts-jdk21

USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends jq git curl unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY --from=jdk17 /opt/java/openjdk /opt/jdk17
COPY --from=maven /usr/share/maven /opt/maven
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# The agent-trusted secret is written here (init.groovy.d/agent-secret.groovy); the named volume takes this owner.
RUN mkdir -p /var/jenkins_agent_secret && chown jenkins:jenkins /var/jenkins_agent_secret && chmod 700 /var/jenkins_agent_secret

ENV JDK17_HOME=/opt/jdk17 \
    MAVEN_HOME=/opt/maven \
    PATH=/opt/maven/bin:$PATH

USER jenkins

COPY --chown=jenkins:jenkins plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli --plugin-file /usr/share/jenkins/ref/plugins.txt

# No setup wizard: JCasC (added in P1.2) configures everything.
ENV JAVA_OPTS="-Djenkins.install.runSetupWizard=false"
