<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/aa279ad9-c67c-4a4d-95a0-5f8f356da277

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## FastAPI Backend

Set `VITE_API_BASE_URL` in the frontend environment (for example, in `.env.local`) to the
FastAPI base URL, such as `http://localhost:8000`. The frontend requires this value and does
not substitute local demo data when the API is unavailable. Offline submissions are queued
only when the app detects a disconnected backend or browser.

On startup, the backend seeds the `admin@smartattend.edu` and
`teacher@smartattend.edu` operator accounts and the five BSCS-7 Computer Science courses.
PDF attendance report exports require `fpdf2` in the backend Python environment
(`python -m pip install fpdf2`).
