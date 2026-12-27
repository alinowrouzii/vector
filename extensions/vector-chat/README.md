# Vector Chat

Vector Chat is a bundled-source extension prototype that adds a chat view for custom OpenAI-compatible endpoints.

## Features

- Activity Bar chat view with a Cursor-inspired conversation layout.
- Add multiple provider connections with a display name, API base URL, model ID, and API key.
- Streaming responses through the OpenAI Chat Completions API.
- API keys stored with VS Code `SecretStorage`; endpoint and model metadata stored in extension global state.
- HTTPS endpoints are required, except localhost HTTP endpoints for local development.

## Add a provider

Run **Vector Chat: Add OpenAI-Compatible Model** from the Command Palette, or use the plus button in the chat view.

For 9Router, use the OpenAI-compatible base URL and API key from your 9Router account, then enter the exact model identifier shown by 9Router. Do not append `/chat/completions` to the base URL; Vector Chat adds that path (or uses it if already present).

## Development

From the repository root:

```sh
pnpm install
pnpm exec gulp compile-extension:vector-chat
```

For local extension development, launch the editor with this extension's development path, or package it as a VSIX using the repository's extension packaging workflow.

> This initial implementation is a text-chat client. It does not yet provide Cursor-style workspace indexing, file editing tools, terminal execution, image input, or agentic multi-step code changes. Those require additional integrations.
