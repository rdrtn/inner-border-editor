# Inner Border Editor

A lightweight, 100% client-side web app for inserting crisp inner borders into static images (`PNG`, `JPEG`, `WebP`) and **animated GIFs** while preserving full animation, frame timing, transparency, and looping.

## Features
- **Click or drag-and-drop** any image or animated GIF (plus a built-in sample animated GIF generator).
- **Border color dropdown**: `Black (#000000)`, `Gray (#808080)`, or `Custom` (validated hex input + synced color swatch).
- **Adjustable border width** with live proportional preview (animated GIFs keep playing smoothly while you adjust).
- **Zero backend / zero dependencies**: Pure-JS GIF89a decoder, compositor, quantizer, and LZW encoder (`gif-codec.js`). Images never leave the browser.

## Local Development
Serve the directory with any static HTTP server (needed for ES modules):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Running Tests
Requires Node.js 20+ and Python 3 with Pillow (`pip install pillow`):

```bash
python3 tests/verify_gif.py
```

## Deployment
- **GitHub Pages (Automated):** Pushing to `main` runs `.github/workflows/deploy.yml`, which executes the GIF codec test suite and publishes the static site automatically.
- **Cloudflare Pages / Netlify / Vercel:** Connect the repository with build command empty and publish directory `.` (`_headers` is preconfigured with strict CSP and cache headers).
