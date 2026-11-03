# Local person detection

The bundled graph is TensorFlow's COCO-SSD **SSD MobileNet v2**. It is
loaded from `sentry-model://renderer/models/person/model.json` and all 17
weight shards are shipped with the application. There is no remote model
request during application use. The adjacent LICENSE is the upstream
TensorFlow Models Apache 2.0 license.

Source: https://storage.googleapis.com/tfjs-models/savedmodel/ssd_mobilenet_v2/model.json
Reference implementation: https://github.com/tensorflow/tfjs-models/tree/master/coco-ssd
Retrieved: 2026-11-02. Exact file sizes and SHA-256 hashes are recorded in
`../inference-integrity.json` and checked by the asset integrity test.

The more compact SSDLite graph missed a second person with their face masked
in a controlled image regression. SSD MobileNet v2 found both people in that
same scene while preserving the owner-only suppression case. This is evidence
for that fixture, not a claim that a detector finds every occluded person.
Physical participants, back-facing people and low-light scenes still require
manual acceptance.

Inference uses the TFJS runtime included in `@vladmandic/face-api`, with local
TFJS 4.22.0 WebAssembly files in `../wasm`. CPU is the fallback when local WASM
cannot initialize. Neither backend depends on hidden-window GPU readback.
