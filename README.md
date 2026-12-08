# Sound Slicer Studio

Sound Slicer is a browser-based audio editor for separating a song into stems and rearranging them on a multitrack timeline.

## Run locally

From the repository root, start a static server:

```sh
python3 -m http.server 8000
```

Open http://localhost:8000 and select **After Hours** to try the editor with pre-separated demo stems.

## Features

- Import an audio file or paste a direct audio URL from a host that permits browser requests.
- Separate a mix into vocals, drums, bass, and other instruments with HTDemucs. Quick Split provides frequency and stereo layers.
- Move, trim, split, duplicate, and stretch clips. Adjust clip volume and fades, or use **Bring forward** to lower overlapping clips.
- Solo or mute stems, loop a section, and export the edited mix as a WAV file.

Playback and export use the Web Audio API. AI separation runs in a web worker through [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/) and downloads the [HTDemucs model](https://huggingface.co/StemSplitio/htdemucs-onnx) on demand. Audio processing stays in the browser.
