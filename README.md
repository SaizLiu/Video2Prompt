# Video2Prompt

Video2Prompt is a Chrome and Edge extension that turns web videos into structured AI video generation prompts.

## Features

- Right-click a video on a web page to start analysis
- Extract frames and page context for webpage videos
- Support a local video file upload fallback when page analysis is not available
- Use an OpenAI-compatible API endpoint
- Keep your API key in browser local storage
- Generate structured prompts with timeline, style, effects, and shot details

## Supported Browsers

- Chrome
- Edge

## Install from source

1. Download or clone this repository.
2. Open `chrome://extensions/` or `edge://extensions/`.
3. Enable Developer mode.
4. Click Load unpacked.
5. Select this repository folder.

## How to use

1. Open the extension options page.
2. Set your API Base URL, API Key, and model name.
3. Open a page with a video, then use the extension entry point to analyze it.
4. Review the generated structured prompt in the result panel.
5. Use local video upload if webpage analysis is not suitable.

## API configuration

This extension uses an OpenAI-compatible API.

Required settings:
- API Base URL
- API Key
- Model Name

## Privacy and permissions

- The API key is stored locally in the extension only.
- Requests are sent from the extension background side.
- The extension does not use a hosted backend.
- `<all_urls>` is currently required for webpage video detection.
- The API key is not exposed in page DOM or URL by design.

## Known limitations

- The first release focuses on Chrome and Edge.
- Webpage video analysis depends on page structure and browser permissions.
- Results depend on the selected API model and endpoint quality.

## Release download

Download the packaged extension from the GitHub Releases page for `v0.1.0`.

## Version

`v0.1.0`
