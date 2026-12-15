#!/usr/bin/env bash
# Build standalone Windows FFmpeg and FFprobe with matching source.
# This is for the developer only; the installer includes both tools.
set -euo pipefail
umask 022
if [ "$(uname -s):$(uname -m)" != Linux:x86_64 ]; then
  echo 'Run this toolchain build on x86-64 Linux.' >&2
  exit 1
fi
cache="${TITAN_WIN_CACHE:-$PWD/release/.cache}"
mkdir -p "$cache"
cache="$(cd "$cache" && pwd)"
output="$cache/media"
if [ -e "$output" ]; then
  echo "Media bundle already exists: $output" >&2
  exit 1
fi
stage="$(mktemp -d "$cache/.media.XXXXXXXX")"
cleanup() {
  if [ -f "$stage/ffmpeg/ffbuild/config.log" ]; then
    cp "$stage/ffmpeg/ffbuild/config.log" "$cache/ffmpeg-config.log"
  fi
  rm -rf -- "$stage"
}
trap cleanup EXIT
cd "$stage"

download() {
  local name="$1" url="$2" sha="$3"
  if [ ! -f "$cache/$name" ]; then
    curl --proto '=https' --fail --location --silent --show-error --retry 2 \
      --max-time 300 "$url" -o "$stage/$name.part"
    printf '%s  %s\n' "$sha" "$stage/$name.part" | sha256sum -c -
    mv "$stage/$name.part" "$cache/$name"
  fi
  printf '%s  %s\n' "$sha" "$cache/$name" | sha256sum -c -
}

ffmpeg=ffmpeg-9.1.tar.xz
x264=x264-0480cb0.tar.xz
zlib=zlib-1.4.tar.xz
download "$ffmpeg" https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz \
  1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
download "$x264" 'https://deb.debian.org/debian/pool/main/x/x264/x264_0.165.3223+git20250910.0480cb0.orig.tar.xz' \
  de68ca43d0c6e09baeb86a38ed5cde86b0a84a21d6babcc569804201dc9df133
download llvm-mingw.tar.xz 'https://github.com/mstorsjo/llvm-mingw/releases/download/20261202/llvm-mingw-20261202-ucrt-ubuntu-22.04-x86_64.tar.xz' \
  a6e2251b0e80035795726afe6b8f5be7c095826ff28434188ce18c4b82f0802b
download nasm.deb 'https://deb.debian.org/debian/pool/main/n/nasm/nasm_2.16.03-1_amd64.deb' \
  e5096e91356d643f54d46f3ede1d8d44e45c81a3995fb057c28ec51e3791818f
download "$zlib" "https://zlib.net/$zlib" \
  4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c
mkdir x264 ffmpeg zlib llvm tools bundle
tar -xf "$cache/$ffmpeg" -C ffmpeg --strip-components=1
tar -xf "$cache/$x264" -C x264 --strip-components=1
tar -xf "$cache/$zlib" -C zlib --strip-components=1
tar -xf "$cache/llvm-mingw.tar.xz" -C llvm --strip-components=1
dpkg-deb -x "$cache/nasm.deb" tools
export PATH="$stage/llvm/bin:$stage/tools/usr/bin:$PATH"
export PKG_CONFIG_LIBDIR="$stage/lib/lib/pkgconfig"
export PKG_CONFIG_PATH=
threads="$(nproc)"
if [ "$threads" -gt 8 ]; then threads=8; fi
host=x86_64-w64-mingw32

# Unmodified sources, static GPL build with x264 and no nonfree options.
# setparams is required by the installed HyperFrames SDR H.264 encoder.
cd "$stage/x264"
./configure --host="$host" --cross-prefix="$host-" --prefix="$stage/lib" \
  --enable-static --disable-cli --disable-opencl
make -j "$threads" > "$cache/x264-build.log" 2>&1
make install >> "$cache/x264-build.log" 2>&1

cd "$stage/zlib"
make -f win32/Makefile.gcc PREFIX="$host-" -j "$threads" libz.a > "$cache/zlib-build.log" 2>&1
cp libz.a "$stage/lib/lib/"
cp zlib.h zconf.h "$stage/lib/include/"

cd "$stage/ffmpeg"
./configure --arch=x86_64 --target-os=mingw32 --cross-prefix="$host-" \
  --enable-cross-compile --pkg-config=pkg-config --pkg-config-flags=--static \
  --extra-cflags="-I$stage/lib/include" --extra-ldflags="-L$stage/lib/lib" \
  --enable-gpl --enable-libx264 --enable-zlib --enable-static --disable-shared \
  --disable-autodetect --disable-debug --disable-doc --disable-ffplay \
  --disable-network --disable-everything \
  --enable-protocol=file,pipe,fd --enable-indev=lavfi \
  --enable-demuxer='mov,matroska,mp3,wav,aac,ogg,flac,mjpeg,image2,image2pipe,image_jpeg_pipe,image_png_pipe,image_webp_pipe,gif,rawvideo,concat' \
  --enable-muxer='mov,mp4,ipod,matroska,webm,wav,adts,image2,image2pipe,mjpeg,null,rawvideo,pcm_s16le,nut,gif,flac' \
  --enable-decoder='h264,hevc,av1,vp8,vp9,mpeg4,mpeg2video,prores,dnxhd,mjpeg,png,webp,gif,bmp,targa,rawvideo,aac,ac3,eac3,mp3,mp3float,opus,vorbis,flac,alac,adpcm_ima_wav,adpcm_ms,pcm_*' \
  --enable-parser='h264,hevc,av1,vp8,vp9,mpeg4video,mpegaudio,opus,mjpeg,png,webp' \
  --enable-encoder='libx264,aac,mjpeg,png,rawvideo,wrapped_avframe,pcm_s16le,pcm_s24le,pcm_s32le,flac,prores_ks,gif' \
  --enable-filter='scale,format,setparams,setsar,setdar,fps,pad,tile,select,showinfo,null,nullsrc,nullsink,anull,anullsrc,anullsink,aformat,aresample,atrim,trim,asetpts,setpts,volume,adelay,amix,astats,silencedetect,loudnorm,sine,color,testsrc,testsrc2,pan,apad,atempo,amerge,afade,crop,concat,overlay,tpad,hstack,vstack,drawbox' \
  --enable-bsf='aac_adtstoasc,extract_extradata,h264_mp4toannexb,hevc_mp4toannexb,hevc_metadata,vp9_superframe,vp9_superframe_split'
grep -qx 'CONFIG_SETPARAMS_FILTER=yes' ffbuild/config.mak
make -j "$threads" ffmpeg.exe ffprobe.exe > "$cache/ffmpeg-build.log" 2>&1

mkdir -p "$stage/bundle/bin" "$stage/bundle/source"
cp ffmpeg.exe ffprobe.exe "$stage/bundle/bin/"
cp COPYING.GPLv2 COPYING.GPLv3 LICENSE.md "$stage/bundle/source/"
cp "$stage/x264/COPYING" "$stage/bundle/source/x264-COPYING"
cp "$stage/zlib/LICENSE" "$stage/bundle/source/zlib-LICENSE"
cp "$cache/$ffmpeg" "$cache/$x264" "$cache/$zlib" "$stage/bundle/source/"
sed "s|$stage|BUILD_DIR|g" "$stage/ffmpeg/ffbuild/config.mak" > "$stage/bundle/source/ffmpeg-config.mak"
sed "s|$stage|BUILD_DIR|g" "$stage/x264/config.mak" > "$stage/bundle/source/x264-config.mak"
cd "$stage/bundle"
sha256sum bin/ffmpeg.exe bin/ffprobe.exe source/*.tar.xz > SHA256SUMS
mv "$stage/bundle" "$output"
printf 'Media bundle: %s\n' "$output"
