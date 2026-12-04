#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -eu
cd -- "$(dirname -- "$(realpath -- "$0")")/.."
source scripts/build-env.sh
if [[ -z ${JAVA_HOME:-} && -d $tool_dir/jdk ]]; then export JAVA_HOME="$tool_dir/jdk"; fi
if [[ -z ${ANDROID_HOME:-} && -z ${ANDROID_SDK_ROOT:-} && -d $tool_dir/sdk ]]; then
  export ANDROID_HOME="$tool_dir/sdk"
fi
if [[ -z ${GRADLE_USER_HOME:-} && -d $tool_dir/gradle-home ]]; then
  export GRADLE_USER_HOME="$tool_dir/gradle-home"
fi
pnpm run prepare:android
cd apps/android/android
gradle=./gradlew
if [[ -x $tool_dir/gradle-8.14.3/bin/gradle ]]; then gradle="$tool_dir/gradle-8.14.3/bin/gradle"; fi
"$gradle" --no-daemon "$@" :app:assembleDebug
apk="$PWD/app/build/outputs/apk/debug/app-debug.apk"
test -s "$apk"
printf '%s\n' "$apk"
