# Code and assets

Laser Photo Lab 0.1 is an independent fork of Laser Dither Studio by Ben Adam.
Upstream revision c722582e87486e164851339181afd3523f7f04f5.
Original and modified application code distributed under the enclosed MIT license.
The built-in test image is drawn by the app. No user photos or Imag-R assets are bundled.
The photographic wood and slate simulations use modified CC0 textures by Poly Haven.
See https://polyhaven.com/a/fine_grained_wood and https://polyhaven.com/a/slate_floor_02.
The slate texture is cropped within a single tile and tone-adjusted. The wood texture
is rotated and tone-adjusted. Additional wood profiles share the base wood processor
and use preview tints. All material response and spot settings are provisional.
AI edition software and weights carry their own notices and terms, reproduced below.

## Native 2× model credits

- **NomosUni SPAN** uses `2xNomosUni_span_multijpg` by Philip Hofmann (Helaman), licensed CC BY 4.0. The ONNX conversion by kortique is included as published. [Original model](https://openmodeldb.info/models/2x-NomosUni-span-multijpg) · [ONNX conversion](https://huggingface.co/kortique/photoview-ai-models) · [License](https://creativecommons.org/licenses/by/4.0/)
- **Clark Swin2SR Lightweight x2 Ternary** uses Clark Labs’ release under Apache 2.0. It is based on the Swin2SR architecture by Conde et al. and the `caidas/swin2SR-lightweight-x2-64` weights. The model file is included as published. [Model and license](https://huggingface.co/clark-labs/clark-swin2sr-lightweight-x2-1.58bit)

## Test evidence

The Eileen Collins sample is a NASA public-domain photo as distributed by scikit-image 0.24.0.
The Chelsea image is CC0 by Stefan van der Walt as distributed by scikit-image.
The smaller RGBA fixture is a resized NASA sample with a synthetic transparent edge.
https://scikit-image.org/docs/stable/api/skimage.data.html
