#!/usr/bin/env bash
set -euo pipefail
base=node_modules/@skillninja/shortmovie-telop-model-p
mkdir -p .model
cp "${base}0/"*.json .model/
cat "${base}"{0,1,2,3}/model.bin.part* > .model/model.bin
echo "$(cat "${base}0/model.sha256")  .model/model.bin" | sha256sum -c -
cp node_modules/@fontsource-variable/*/files/*-latin-wght-normal.woff2 .model/
