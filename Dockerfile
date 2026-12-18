FROM debian:trixie-slim

# Must match the owner of the server files on the host (id -u csgo / id -g csgo)
ARG CSGO_UID=1001
ARG CSGO_GID=1001

# 32-bit runtime libraries for srcds and SteamCMD
RUN dpkg --add-architecture i386 \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      lib32gcc-s1 lib32stdc++6 ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

RUN groupadd -g "$CSGO_GID" csgo \
 && useradd -m -u "$CSGO_UID" -g "$CSGO_GID" -s /bin/bash csgo

USER csgo
WORKDIR /home/csgo

# SteamCMD + the steamclient.so link srcds needs
RUN mkdir steamcmd \
 && curl -sL https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz \
    | tar xz -C steamcmd \
 && (./steamcmd/steamcmd.sh +quit || true) \
 && test -f steamcmd/linux32/steamclient.so \
 && mkdir -p .steam/sdk32 \
 && ln -s /home/csgo/steamcmd/linux32/steamclient.so .steam/sdk32/steamclient.so

COPY --chmod=755 entrypoint.sh /entrypoint.sh

VOLUME /server
ENTRYPOINT ["/entrypoint.sh"]
