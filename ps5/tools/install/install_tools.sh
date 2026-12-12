#!/usr/bin/env bash
# Builds the localization tools from source at the pinned commits in tools.lock (Linux / macOS / WSL).
# usage: bash install_tools.sh [prefix]        default prefix: $HOME/arabic-tools
# Needs: git, python3+pip, cargo (rustup), cmake+g++/make, dotnet SDK 8 and 10 (apt: dotnet-sdk-8.0 dotnet-sdk-10.0).
# Nothing here touches the PS5 or any game file. Every tool is built; a failure of one does not stop the others.
set -u
PREFIX="${1:-$HOME/arabic-tools}"; HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$PREFIX/src"; BIN="$PREFIX/bin"; LOG="$PREFIX/log"; mkdir -p "$SRC" "$BIN" "$LOG"
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 GIT_LFS_SKIP_SMUDGE=1
declare -A RESULT
lock() { awk -v n="$1" '$1==n {print $2, $3}' "$HERE/tools.lock"; }
fetch() { # name -> checkout the pinned commit (shallow) into $SRC/name
  local n="$1" url sha; read -r url sha < <(lock "$n"); local d="$SRC/$n"
  if [ ! -d "$d/.git" ]; then git init -q "$d" && git -C "$d" remote add origin "$url"; fi
  git -C "$d" fetch -q --depth 1 origin "$sha" && git -C "$d" checkout -q FETCH_HEAD && echo "$d"
}
run() { # name command...  -> runs, logs, records the outcome
  local n="$1"; shift; if ( "$@" ) > "$LOG/$n.log" 2>&1; then RESULT[$n]="OK"; else RESULT[$n]="FAILED (see $LOG/$n.log)"; fi
}
need() { command -v "$1" >/dev/null 2>&1; }

t_python() { pip3 install --break-system-packages -q "UnityPy>=1.20" arabic-reshaper python-bidi fonttools Pillow freetype-py lz4 numpy || pip3 install -q "UnityPy>=1.20" arabic-reshaper python-bidi fonttools Pillow freetype-py lz4 numpy; }
t_repak() { d=$(fetch repak) && cd "$d" && cargo build --release -p repak_cli && cp target/release/repak "$BIN/"; }
t_retoc() { d=$(fetch retoc) && cd "$d" && cargo build --release -p retoc_cli && cp target/release/retoc "$BIN/"; }
t_hdiff() { d=$(fetch HDiffPatch) && cd "$d" && make -j4 LZMA=0 ZSTD=0 LDEF=0 BZIP2=0 ZLIB=0 XXH=0 MD5=0 BSD=0 VCD=0 && cp hdiffz hpatchz "$BIN/"; }
t_msdf() { d=$(fetch msdf-atlas-gen) && cd "$d" && git submodule update --init --depth 1 && mkdir -p build && cd build &&
  cmake .. -DCMAKE_BUILD_TYPE=Release -DMSDF_ATLAS_USE_VCPKG=OFF -DMSDF_ATLAS_USE_SKIA=OFF -DMSDF_ATLAS_MSDFGEN_EXTERNAL=OFF -DMSDFGEN_DISABLE_SVG=ON -DMSDF_ATLAS_BUILD_STANDALONE=ON &&
  cmake --build . -j4 && cp bin/msdf-atlas-gen "$BIN/"; }
t_il2cpp() { d=$(fetch Il2CppDumper) && cd "$d" && dotnet publish Il2CppDumper -c Release -f net8.0 -o "$PREFIX/Il2CppDumper" &&
  printf '#!/bin/sh\nexec dotnet "%s/Il2CppDumper/Il2CppDumper.dll" "$@"\n' "$PREFIX" > "$BIN/Il2CppDumper" && chmod +x "$BIN/Il2CppDumper"; }
t_utmt() { d=$(fetch UndertaleModTool) && cd "$d" && git submodule update --init --depth 1 && dotnet publish UndertaleModCli/UndertaleModCli.csproj -c Release -o "$PREFIX/UndertaleModCli" &&
  printf '#!/bin/sh\nexec dotnet "%s/UndertaleModCli/UndertaleModCli.dll" "$@"\n' "$PREFIX" > "$BIN/UndertaleModCli" && chmod +x "$BIN/UndertaleModCli"; }
t_uabea() { d=$(fetch UABEA) && cd "$d" && dotnet publish UABEAvalonia/UABEAvalonia.csproj -c Release -o "$PREFIX/UABEA"; } # GUI app; needs the www.myget.org package feed
t_src_only() { fetch "$1" >/dev/null; }   # Windows-only or too heavy to build here: source only

need git     || { echo "git missing"; exit 1; }
need python3 && run python t_python   || RESULT[python]="SKIPPED (python3 missing)"
need cargo   && { run repak t_repak; run retoc t_retoc; } || { RESULT[repak]="SKIPPED (cargo missing)"; RESULT[retoc]="SKIPPED (cargo missing)"; }
need make && need g++ && run HDiffPatch t_hdiff || RESULT[HDiffPatch]="SKIPPED (make/g++ missing)"
need cmake && need g++ && run msdf-atlas-gen t_msdf || RESULT[msdf-atlas-gen]="SKIPPED (cmake/g++ missing)"
if need dotnet; then
  run Il2CppDumper t_il2cpp
  dotnet --list-sdks | grep -q '^10\.' && run UndertaleModCli t_utmt || RESULT[UndertaleModCli]="SKIPPED (needs .NET SDK 10)"
  run UABEA t_uabea
else RESULT[Il2CppDumper]="SKIPPED (dotnet missing)"; RESULT[UndertaleModCli]="SKIPPED (dotnet missing)"; RESULT[UABEA]="SKIPPED (dotnet missing)"; fi
for n in UE4localizationsTool PS4PKGTool gdsdecomp; do run "$n(source-only)" t_src_only "$n"; done
echo; echo "== result (prefix: $PREFIX) =="; for k in "${!RESULT[@]}"; do printf '%-28s %s\n' "$k" "${RESULT[$k]}"; done | sort
echo; echo "Add to PATH:  export PATH=\"$BIN:\$PATH\""
