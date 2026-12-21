#!/bin/bash
# The Mac's pinned Node, sourced by setup-toolchain.sh and setup-shots-user.sh.
# 26.15.1: the newest 26.x on 18 Dec 2026 (the repo's .nvmrc says 26).

NODE_VERSION=26.15.1

# install_node <tools folder>: the official arm64 build, checked against the published checksum, in
# <tools folder>/node-v<version>-darwin-arm64, with <tools folder>/node linking to it. Safe to run again.
install_node() {
  local tools="$1" node_name="node-v$NODE_VERSION-darwin-arm64"
  if [ ! -x "$tools/$node_name/bin/node" ]; then
    node_tmp=$(mktemp -d) # not local: the trap reads it at exit
    trap 'rm -rf "$node_tmp"' EXIT
    curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$node_name.tar.gz" -o "$node_tmp/$node_name.tar.gz"
    curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" -o "$node_tmp/SHASUMS256.txt"
    (cd "$node_tmp" && grep " $node_name.tar.gz\$" SHASUMS256.txt | shasum -a 256 -c -)
    tar -xzf "$node_tmp/$node_name.tar.gz" -C "$tools"
  fi
  ln -sfn "$tools/$node_name" "$tools/node"
}
