# Android builder: runs `eas build --local --platform android` for apps/mobile.
# Versions looked up 2026-12-06:
#   JDK 17, NDK 27.1.12297006: docs.expo.dev/build-reference/infrastructure (image sdk-58 uses
#     Java 17 and NDK 27.1.12297006), matching RN 0.88's ndkVersion in
#     node_modules/react-native/gradle/libs.versions.toml and its jvmToolchain(17).
#   compileSdk 37, build-tools 37.0.0: same libs.versions.toml (RN 0.88.1).
#   Platform package android-37.0: verified with `sdkmanager --list` on 2026-12-06 (Android platforms use minor-versioned names since 36.1).
#   Node 26: .nvmrc (Expo's own image uses 22, but the repo pins 26).
#   eas-cli 28.2.0 and the matching eas-cli-local-build-plugin 28.2.0: `npm view` (same version).
#   Command-line tools 13114758: dl.google.com/android/repository (latest at lookup time).
ARG NODE_IMAGE=node:26.14-bookworm
FROM ${NODE_IMAGE}

ARG JDK_VERSION=17
ARG CMDLINE_TOOLS_BUILD=13114758
ARG ANDROID_PLATFORM=android-37.0
ARG ANDROID_BUILD_TOOLS=37.0.0
ARG ANDROID_NDK=27.1.12297006
ARG EAS_CLI_VERSION=28.2.0
ARG UID=1000
ARG GID=1000

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    JAVA_HOME=/usr/lib/jvm/java-${JDK_VERSION}-openjdk-amd64 \
    EAS_LOCAL_BUILD_PLUGIN_PATH=/usr/local/bin/eas-cli-local-build-plugin
ENV PATH="${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/platform-tools:${PATH}"

# JAVA_HOME assumes amd64 (the CI and build hosts); the test fails the build early otherwise.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        openjdk-${JDK_VERSION}-jdk-headless git jq unzip curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && test -d "$JAVA_HOME"

# The node image's `node` user owns UID/GID 1000; drop it so any UID/GID (including 1000) works.
# The SDK dir is created and owned by builder before the install, so no big chown layer is needed.
RUN (userdel -r node 2>/dev/null || true) \
    && (groupdel node 2>/dev/null || true) \
    && groupadd -o -g "${GID}" builder \
    && useradd -o -m -u "${UID}" -g "${GID}" -s /bin/bash -d /home/builder builder \
    && mkdir -p "$ANDROID_HOME" /work /cache /keystore \
    && chown builder:builder "$ANDROID_HOME" /work /cache \
    && git config --system safe.directory '*'

# eas build --local fetches eas-cli-local-build-plugin at run time unless
# EAS_LOCAL_BUILD_PLUGIN_PATH points at an installed one; install it so builds need no network install.
# npm creates the plugin's bin link in /usr/local/bin itself.
RUN npm install -g "eas-cli@${EAS_CLI_VERSION}" "eas-cli-local-build-plugin@${EAS_CLI_VERSION}" \
    && test -x "$EAS_LOCAL_BUILD_PLUGIN_PATH"

USER builder
ENV HOME=/home/builder
RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && curl -fsSL -o /tmp/cmdline-tools.zip \
        "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_BUILD}_latest.zip" \
    && unzip -q /tmp/cmdline-tools.zip -d "$ANDROID_HOME/cmdline-tools" \
    && mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest" \
    && rm /tmp/cmdline-tools.zip \
    && (yes || true) | sdkmanager --licenses >/dev/null \
    && sdkmanager --install "platform-tools" "platforms;${ANDROID_PLATFORM}" \
        "build-tools;${ANDROID_BUILD_TOOLS}" "ndk;${ANDROID_NDK}"

WORKDIR /work
