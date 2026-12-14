# The agent image (B5 §4): agent-trusted (compose service) and the build containers (Docker cloud, label build).
# jenkins/inbound-agent connects to the controller over WebSocket; the toolchain is the controller image's:
# pipelines set JAVA_HOME=$JDK17_HOME for Maven.

FROM eclipse-temurin:17-jdk AS jdk17
# 3.9.11: inside mule-maven-plugin's supported range and below the 3.9.12 parallel-put change (F11).
FROM maven:3.9.11-eclipse-temurin-17 AS maven
FROM node:24.22.1-bookworm-slim AS node
# Read-only seed of public Maven artifacts (F44): the seed app packaged and stamped once, checksums enforced (-C).
# Builds read it after their empty ~/.m2 (maven.repo.local.tail), so nothing a build downloads lands in it.
FROM maven AS m2seed
COPY m2-seed /seed
RUN cd /seed \
 && mvn -B -C -Dmaven.repo.local=/opt/m2-seed -DskipMunitTests clean package \
 && mvn -B -C -Dmaven.repo.local=/opt/m2-seed org.codehaus.mojo:versions-maven-plugin:2.18.0:set -DnewVersion=1.0.0 -DgenerateBackupPoms=false \
 && find /opt/m2-seed \( -name '*.lastUpdated' -o -name 'resolver-status.properties' \) -delete

FROM jenkins/inbound-agent:3395.v6e5377b_0fb_3c-3-jdk21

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
# Owned by root: the jenkins user reads it, no build writes it.
COPY --from=m2seed /opt/m2-seed /opt/m2-seed

ENV JDK17_HOME=/opt/jdk17 \
    MAVEN_HOME=/opt/maven \
    PATH=/opt/maven/bin:$PATH \
    M2_SEED=/opt/m2-seed

USER jenkins
