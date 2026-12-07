FROM mcr.microsoft.com/devcontainers/typescript-node

ARG WASI_SDK_VERSION=33

ENV DEBIAN_FRONTEND=noninteractive
ENV WASI_SDK_ROOT=/opt/wasi-sdk
ENV IO_HOME=/opt/io

USER root

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    build-essential \
    clang \
    llvm \
    pkg-config \
    python3 \
 && rm -rf /var/lib/apt/lists/*

# -----------------------------
# wasi-sdk
# -----------------------------
RUN ARCH=$(uname -m) \
 && case "$ARCH" in \
      x86_64) WASI_ARCH="x86_64" ;; \
      aarch64|arm64) WASI_ARCH="arm64" ;; \
      *) echo "unsupported arch: $ARCH" && exit 1 ;; \
    esac \
 && WASI_TARBALL="wasi-sdk-${WASI_SDK_VERSION}.0-${WASI_ARCH}-linux" \
 && curl -fsSL \
    "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${WASI_SDK_VERSION}/${WASI_TARBALL}.tar.gz" \
    -o /tmp/wasi-sdk.tar.gz \
 && tar -xzf /tmp/wasi-sdk.tar.gz -C /opt \
 && mv "/opt/${WASI_TARBALL}" "${WASI_SDK_ROOT}" \
 && ln -s "${WASI_SDK_ROOT}" /root/wasi-sdk \
 && rm /tmp/wasi-sdk.tar.gz

ENV PATH="${WASI_SDK_ROOT}/bin:${PATH}"

# -----------------------------
# wasmtime
# -----------------------------
RUN curl https://wasmtime.dev/install.sh -sSf | bash \
 && test -x /root/.wasmtime/bin/wasmtime \
 && cp /root/.wasmtime/bin/wasmtime /usr/local/bin/wasmtime

# -----------------------------
# Io source
# -----------------------------
# io-nodejs (npm latest, 0.3.0) drives the VM through io_eval_input/io_resume_eval.
# Upstream replaced that API with a tick scheduler in cc45e13 (2026-11-16), so
# newer Io builds break every JS `await` made through io-nodejs. Keep IO_REF at
# the last compatible commit until io-nodejs supports the new API.
ARG IO_REF=18646aa32ad90642ac6b7982850a21b6906a9850
RUN git clone https://github.com/IoLanguage/io.git ${IO_HOME} \
 && git -C ${IO_HOME} checkout --quiet ${IO_REF}

WORKDIR ${IO_HOME}

RUN git config --global url."https://github.com/".insteadOf git@github.com: \
 && git submodule sync --recursive \
 && git submodule update --init --recursive

ENV IO_CFLAGS="-I ./deps/parson \
-I ./deps/libtommath \
-DLTM_ISO_C99 \
-D__STDC_IEC_559__=1 \
-I./libs/garbagecollector/source \
-I./libs/basekit/source \
-I./libs/iovm/source \
-I ./libs/basekit/source/simd_cph/include \
-Wno-incompatible-pointer-types"

# -----------------------------
# Build Io
# -----------------------------
RUN make -j$(nproc) CFLAGS="${IO_CFLAGS}"
RUN make browser CFLAGS="${IO_CFLAGS}"

# -----------------------------
# io-nodejs bridge (npm dist-tag resolved at build time)
# -----------------------------
# Installed as a reference copy for agents and for the language pack checks.
# Node projects still add it as their own dependency (ESM ignores NODE_PATH).
ARG IO_NODEJS_VERSION=latest
ENV IO_NODEJS_HOME=/opt/io-nodejs
ENV IO_WASM=${IO_HOME}/browser/io_browser.wasm
RUN mkdir -p ${IO_NODEJS_HOME} \
 && cd ${IO_NODEJS_HOME} \
 && npm init -y > /dev/null \
 && npm install --no-audit --no-fund "@on-the-ground/io-nodejs@${IO_NODEJS_VERSION}"

# -----------------------------
# Convenience launcher
# -----------------------------
RUN printf '#!/bin/bash\nwasmtime /opt/io/build/bin/io_static "$@"\n' > /usr/local/bin/io \
 && chmod +x /usr/local/bin/io

# -----------------------------
# Io language pack for coding agents (tool-neutral)
# -----------------------------
ENV IO_LANGUAGE_PACK=/opt/io-language-pack
COPY io-language-pack ${IO_LANGUAGE_PACK}
RUN sh ${IO_LANGUAGE_PACK}/bin/install.sh

RUN chown -R node:node ${IO_HOME} ${IO_NODEJS_HOME}

COPY .devcontainer/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 8000

USER node

ENTRYPOINT ["/entrypoint.sh"]
