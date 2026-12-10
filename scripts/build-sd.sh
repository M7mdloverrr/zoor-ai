#!/usr/bin/env bash
# Builds the stable-diffusion.cpp CLI for Android and packages it as libsdcli.so, plus the TAESD fast decoder.
set -euo pipefail
SD_REF=50caf6d45204e2abf81c257c2eb625309afc3b3a
ABIS=${1:-arm64-v8a}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
NDK=${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}
[ -n "$NDK" ] || NDK=$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/ndk/* | sort -V | tail -1)
SRC=${SD_SRC:-$ROOT/build/sd.cpp}
if [ ! -d "$SRC/.git" ]; then
  git clone --filter=blob:none https://github.com/leejet/stable-diffusion.cpp "$SRC"
fi
git -C "$SRC" fetch -q origin "$SD_REF" || true
git -C "$SRC" checkout -q "$SD_REF"
git -C "$SRC" submodule update --init --recursive --depth 1
for ABI in ${ABIS//,/ }; do
  OUT="$ROOT/app/src/main/jniLibs/$ABI/libsdcli.so"
  [ -f "$OUT" ] && continue
  EXTRA=()
  [ "$ABI" = arm64-v8a ] && EXTRA=(-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16)
  cmake -S "$SRC" -B "$SRC/build-$ABI" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" -DANDROID_ABI="$ABI" -DANDROID_PLATFORM=28 \
    -DGGML_OPENMP=OFF -DGGML_NATIVE=OFF -DSD_BUILD_SHARED_LIBS=OFF "${EXTRA[@]}"
  cmake --build "$SRC/build-$ABI" --target sd-cli -j"$(nproc)"
  mkdir -p "$(dirname "$OUT")"
  "$NDK"/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip -o "$OUT" "$SRC/build-$ABI/bin/sd-cli"
done
TAE="$ROOT/app/src/main/assets/sd/taesd.safetensors"
if [ ! -f "$TAE" ]; then
  mkdir -p "$(dirname "$TAE")"
  curl -fsSL -o "$TAE" https://huggingface.co/madebyollin/taesd/resolve/main/diffusion_pytorch_model.safetensors
fi
