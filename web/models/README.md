# Beat review model

The build downloads [ResNet-1D](https://github.com/TenzinDhonyoe/ecg-arrhythmia-mitbih-pvc-pac-classifier/tree/74fd3b14e92d7ba69905c323d812948c4d46e680/artifacts/resnet) from Tenzin Dhonyoe's MIT-licensed repository at commit `74fd3b14e92d7ba69905c323d812948c4d46e680`. See [the upstream license](LICENSE). The digest is pinned in [build.js](../build.js).

The network was trained on MIT-BIH MLII ECG at 360 Hz. H10 ECG interpolates a 500 ms H10 window to 180 points and applies linear detrending and standardization. RR ratios use a local median. The classifier is only run on selected timing candidates. The cutoff is a heuristic, not a calibrated medical probability. Noise, boundaries, motion rejection and RR gating can hide events. This is an unvalidated adaptation for personal research. Do not infer clinical diagnoses from its output.
