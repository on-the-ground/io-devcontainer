FROM mcr.microsoft.com/devcontainers/typescript-node

ARG WASI_SDK_VERSION=33
# Source revision used to publish @iolanguage/io 2026.12.7.
ARG IO_REF=d04d311640c0591de09514a2bf045ae4bfa8f9c4
ARG IO_NODEJS_VERSION=1.0.0-rc.1

ENV DEBIAN_FRONTEND=noninteractive
ENV WASI_SDK_ROOT=/opt/wasi-sdk
ENV IO_HOME=/opt/io
ENV IO_NODEJS_HOME=/opt/io-nodejs
ENV IO_LANGUAGE_PACK=/opt/io-language-pack
ENV PATH="${WASI_SDK_ROOT}/bin:${PATH}"
ENV IO_CFLAGS="-I ./deps/parson \
-I ./deps/libtommath \
-DLTM_ISO_C99 \
-D__STDC_IEC_559__=1 \
-I./libs/garbagecollector/source \
-I./libs/basekit/source \
-I./libs/iovm/source \
-I ./libs/basekit/source/simd_cph/include \
-Wno-incompatible-pointer-types"

USER root

# Use one filesystem layer for provisioning so builders that copy snapshots
# can build without creating a full copy at each installation step.
RUN --mount=type=bind,target=/build-context \
    --mount=type=secret,id=io_build_ca <<'BUILD'
set -eu

if [ -r /run/secrets/io_build_ca ]; then
    export CURL_CA_BUNDLE=/run/secrets/io_build_ca
    export GIT_SSL_CAINFO=/run/secrets/io_build_ca
    export NODE_EXTRA_CA_CERTS=/run/secrets/io_build_ca
fi

apt-get update
apt-get install -y --no-install-recommends build-essential clang llvm pkg-config python3
rm -rf /var/lib/apt/lists/*

ARCH=$(uname -m)
case "$ARCH" in
    x86_64) WASI_ARCH=x86_64 ;;
    aarch64|arm64) WASI_ARCH=arm64 ;;
    *) echo "unsupported arch: $ARCH" >&2; exit 1 ;;
esac
WASI_TARBALL="wasi-sdk-${WASI_SDK_VERSION}.0-${WASI_ARCH}-linux"
curl -fsSL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${WASI_SDK_VERSION}/${WASI_TARBALL}.tar.gz" \
    -o /tmp/wasi-sdk.tar.gz
tar -xzf /tmp/wasi-sdk.tar.gz -C /opt
mv "/opt/${WASI_TARBALL}" "$WASI_SDK_ROOT"
ln -s "$WASI_SDK_ROOT" /root/wasi-sdk
rm /tmp/wasi-sdk.tar.gz

curl -fsSL https://wasmtime.dev/install.sh -o /tmp/install-wasmtime.sh
bash /tmp/install-wasmtime.sh
install -m 755 /root/.wasmtime/bin/wasmtime /usr/local/bin/wasmtime
rm /tmp/install-wasmtime.sh

git clone https://github.com/IoLanguage/io.git "$IO_HOME"
cd "$IO_HOME"
git checkout --quiet "$IO_REF"
git config --global url."https://github.com/".insteadOf git@github.com:
git submodule sync --recursive
git submodule update --init --recursive
make -j"$(nproc)" CFLAGS="$IO_CFLAGS"
make browser CFLAGS="$IO_CFLAGS"

# Node projects still install their own dependency. This copy serves the pack.
mkdir -p "$IO_NODEJS_HOME"
cd "$IO_NODEJS_HOME"
npm init -y > /dev/null
npm install --no-audit --no-fund "@on-the-ground/io-nodejs@${IO_NODEJS_VERSION}"

printf '#!/bin/bash\nwasmtime /opt/io/build/bin/io_static "$@"\n' > /usr/local/bin/io
chmod 755 /usr/local/bin/io

cp -R /build-context/io-language-pack "$IO_LANGUAGE_PACK"
chmod -R a+rX "$IO_LANGUAGE_PACK"
sh "$IO_LANGUAGE_PACK/bin/install.sh"

chown -R node:node "$IO_HOME" "$IO_NODEJS_HOME"
install -m 755 /build-context/.devcontainer/entrypoint.sh /entrypoint.sh
BUILD

WORKDIR ${IO_HOME}
EXPOSE 8000
USER node
ENTRYPOINT ["/entrypoint.sh"]
