# ---- ffmpeg ----
# Camera clips are only cut and joined with `-c copy`, so this build leaves out
# every encoder and filter. The AAC decoder is there for probing: without it an
# AAC track is cut one frame off. Debian's package would add 480MB.
FROM node:22-slim AS ffmpeg
WORKDIR /src
RUN sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev make dpkg-dev
RUN apt-get source --download-only ffmpeg && dpkg-source -x ffmpeg_*.dsc ff
RUN cd ff \
  && ./configure \
    --disable-everything --disable-autodetect --disable-network \
    --disable-doc --disable-debug --disable-x86asm \
    --disable-ffplay --disable-ffprobe \
    --disable-avdevice --disable-swscale --disable-postproc \
    --enable-protocol=file \
    --enable-demuxer=mov,concat \
    --enable-muxer=mp4 \
    --enable-parser=h264,hevc,aac,opus \
    --enable-decoder=aac \
    --enable-bsf=setts,aac_adtstoasc,h264_mp4toannexb,hevc_mp4toannexb \
  && make -j"$(nproc)" ffmpeg \
  && strip ffmpeg

# ---- Runtime Base ----
# Shared base with system dependencies
FROM node:22-slim AS runtime-base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY --from=ffmpeg /src/ff/ffmpeg /usr/local/bin/ffmpeg

# ---- Package manifests ----
FROM node:22-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/api/package.json packages/api/
COPY packages/ui/package.json packages/ui/
COPY packages/shared/package.json packages/shared/
COPY patches ./patches

# ---- Dependencies (all) ----
FROM manifests AS deps
RUN npm ci

# ---- Development ----
# Source code mounted as volume at runtime
FROM runtime-base AS dev
RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/ ./
EXPOSE 3000 5173 9229
CMD ["npm", "run", "start", "-w", "api"]

# ---- Build ----
FROM deps AS build
COPY tsconfig.json ./
COPY packages/shared ./packages/shared
COPY packages/ui ./packages/ui
RUN npm run build -w ui

# ---- Production Dependencies ----
# Only what the API loads: Vite has already bundled the UI's packages. npm still
# installs TypeScript as an optional peer and sharp for musl and WebAssembly.
FROM manifests AS prod-deps
RUN npm ci --omit=dev -w api -w shared --include-workspace-root \
  && rm -rf \
    node_modules/typescript node_modules/@typescript \
    node_modules/@img/*linuxmusl* node_modules/@img/sharp-wasm32 \
    node_modules/better-sqlite3/deps \
  && find node_modules -type f \
    \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' \) -delete

# ---- Production ----
FROM runtime-base AS prod
COPY --from=prod-deps /app/node_modules/ ./node_modules/
COPY package.json ./
COPY packages/shared ./packages/shared
COPY packages/api ./packages/api
# The API names Home Assistant entities from the UI's English copy.
COPY packages/ui/src/locales ./packages/ui/src/locales
COPY --from=build /app/packages/ui/dist ./packages/ui/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=3s --retries=3 \
  CMD curl -f http://localhost:3000/api/healthcheck || exit 1
CMD ["node", "--experimental-strip-types", "packages/api/src/main.ts"]
