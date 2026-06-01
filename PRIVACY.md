# Privacy Policy

Video2Prompt is designed to keep your API credentials local to your browser.

## What is stored locally

- Your API Base URL
- Your API Key
- Your model name
- Your custom system prompt

These settings are stored in the extension's local storage only.

## How requests are sent

API requests are sent from the extension background side, not from the web page itself.

## No hosted backend

Video2Prompt does not use a hosted backend service. Your settings and requests remain within your browser and the configured API endpoint.

## Why `<all_urls>` is required

The extension currently needs `<all_urls>` permission to detect videos across normal web pages and prepare webpage analysis.

## No key exposure by design

The extension does not intentionally expose your API key in the page DOM or in the URL.
