/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Vector contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

interface ModelConfig {
	readonly id: string;
	readonly name: string;
	readonly baseUrl: string;
	readonly model: string;
}

interface ChatMessage {
	readonly role: 'system' | 'user' | 'assistant';
	readonly content: string;
}

interface WebviewMessage {
	readonly type: string;
	readonly modelId?: string;
	readonly content?: string;
	readonly messages?: ChatMessage[];
}

const MODELS_KEY = 'vectorChat.models';
const SECRET_PREFIX = 'vectorChat.apiKey.';

export class VectorChatViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewType = 'vectorChat.chatView';

	private view?: vscode.WebviewView;
	private readonly models: ModelConfig[];

	constructor(private readonly context: vscode.ExtensionContext) {
		this.models = context.globalState.get<ModelConfig[]>(MODELS_KEY, []);
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		view.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')]
		};
		view.webview.html = this.getHtml(view.webview);

		view.webview.onDidReceiveMessage((message: WebviewMessage) => {
			switch (message.type) {
				case 'ready':
					this.postModels();
					break;
				case 'addModel':
					void this.addModel();
					break;
				case 'send':
					void this.sendMessage(message);
					break;
			}
		}, undefined, this.context.subscriptions);

		view.onDidDispose(() => {
			if (this.view === view) {
				this.view = undefined;
			}
		});
	}

	async addModel(): Promise<void> {
		const name = await vscode.window.showInputBox({
			title: 'Add OpenAI-compatible provider',
			prompt: 'A friendly name for this connection, e.g. 9Router',
			placeHolder: '9Router',
			ignoreFocusOut: true,
			validateInput: value => value.trim() ? undefined : 'Enter a provider name.'
		});
		if (!name) {
			return;
		}

		const baseUrl = await vscode.window.showInputBox({
			title: 'Provider API base URL',
			prompt: 'Use the OpenAI-compatible API base URL provided by your service.',
			placeHolder: 'https://your-provider.example/v1',
			ignoreFocusOut: true,
			validateInput: value => {
				try {
					const url = new URL(value.trim());
					return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1'
						? undefined : 'Use HTTPS (HTTP is allowed for localhost only).';
				} catch {
					return 'Enter a valid URL.';
				}
			}
		});
		if (!baseUrl) {
			return;
		}

		const model = await vscode.window.showInputBox({
			title: 'Model ID',
			prompt: 'Enter the exact model identifier from your provider.',
			placeHolder: 'openai/gpt-4o-mini',
			ignoreFocusOut: true,
			validateInput: value => value.trim() ? undefined : 'Enter a model ID.'
		});
		if (!model) {
			return;
		}

		const apiKey = await vscode.window.showInputBox({
			title: 'API key',
			prompt: 'The key is stored securely in VS Code SecretStorage.',
			password: true,
			ignoreFocusOut: true,
			validateInput: value => value.trim() ? undefined : 'Enter an API key.'
		});
		if (!apiKey) {
			return;
		}

		const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const config: ModelConfig = {
			id,
			name: name.trim(),
			baseUrl: baseUrl.trim().replace(/\/+$/, ''),
			model: model.trim()
		};

		this.models.push(config);
		await this.context.globalState.update(MODELS_KEY, this.models);
		await this.context.secrets.store(SECRET_PREFIX + id, apiKey.trim());
		this.postModels(id);
		vscode.window.showInformationMessage(`Added ${config.name} / ${config.model} to Vector Chat.`);
	}

	private postModels(selectedId?: string): void {
		this.view?.webview.postMessage({ type: 'models', models: this.models, selectedId });
	}

	private async sendMessage(message: WebviewMessage): Promise<void> {
		const config = this.models.find(model => model.id === message.modelId);
		if (!config || !message.messages?.length) {
			this.view?.webview.postMessage({ type: 'error', error: 'Choose a configured model before sending a message.' });
			return;
		}

		const apiKey = await this.context.secrets.get(SECRET_PREFIX + config.id);
		if (!apiKey) {
			this.view?.webview.postMessage({ type: 'error', error: 'No API key is stored for this model. Remove and add the model again.' });
			return;
		}

		const requestId = `${Date.now()}`;
		this.view?.webview.postMessage({ type: 'streamStart', requestId });
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), vscode.workspace.getConfiguration('vectorChat').get<number>('requestTimeout', 120000));

		try {
			const response = await fetch(this.chatCompletionsUrl(config.baseUrl), {
				method: 'POST',
				headers: {
					'Authorization': `Bearer ${apiKey}`,
					'Content-Type': 'application/json',
					'Accept': 'text/event-stream'
				},
				body: JSON.stringify({
					model: config.model,
					messages: message.messages,
					stream: true
				}),
				signal: controller.signal
			});

			if (!response.ok) {
				const body = await response.text();
				throw new Error(`Provider returned HTTP ${response.status}: ${body.slice(0, 1000)}`);
			}

			if (!response.body) {
				throw new Error('The provider returned an empty response stream.');
			}

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = '';
			let finished = false;

			while (!finished) {
				const { value, done } = await reader.read();
				if (done) {
					break;
				}
				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split(/\r?\n/);
				buffer = lines.pop() ?? '';
				for (const line of lines) {
					if (!line.startsWith('data:')) {
						continue;
					}
					const data = line.slice(5).trim();
					if (data === '[DONE]') {
						finished = true;
						break;
					}
					try {
						const chunk = JSON.parse(data);
						const text = chunk.choices?.[0]?.delta?.content;
						if (typeof text === 'string' && text.length) {
							this.view?.webview.postMessage({ type: 'streamChunk', requestId, content: text });
						}
					} catch {
						// Ignore non-JSON keepalive frames and incomplete provider events.
					}
				}
			}
			this.view?.webview.postMessage({ type: 'streamEnd', requestId });
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			this.view?.webview.postMessage({
				type: 'error',
				requestId,
				error: detail === 'This operation was aborted' ? 'The request timed out.' : detail
			});
		} finally {
			clearTimeout(timeout);
		}
	}

	private chatCompletionsUrl(baseUrl: string): string {
		const url = new URL(baseUrl);
		const path = url.pathname.replace(/\/+$/, '');
		if (path.endsWith('/chat/completions')) {
			return url.toString();
		}
		url.pathname = path.endsWith('/v1') ? `${path}/chat/completions` : `${path}/v1/chat/completions`;
		return url.toString();
	}

	private getHtml(webview: vscode.Webview): string {
		const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'main.js'));
		const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'main.css'));
		const nonce = getNonce();
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
	<link rel="stylesheet" href="${styleUri}">
	<title>Vector Chat</title>
</head>
<body>
	<div class="app">
		<header class="topbar">
			<div class="brand"><span class="brand-mark">V</span><div><strong>Vector Chat</strong><small>Bring your own model</small></div></div>
			<button id="add-model" class="icon-button" title="Add model" aria-label="Add model">＋</button>
		</header>
		<section class="model-row">
			<label for="model-select">MODEL</label>
			<select id="model-select" aria-label="Select model"><option value="">Add a model to get started</option></select>
			<button id="manage-models" class="text-button">Add model</button>
		</section>
		<main id="messages" class="messages">
			<div class="welcome" id="welcome">
				<div class="welcome-icon">✳</div>
				<h1>What are we building?</h1>
				<p>Chat with any OpenAI-compatible model. Connect 9Router or your own endpoint to get started.</p>
				<div class="suggestions">
					<button data-prompt="Explain the architecture of this project.">Understand this codebase</button>
					<button data-prompt="Help me debug the current issue.">Debug an issue</button>
					<button data-prompt="Suggest a refactoring for the current code.">Refactor some code</button>
				</div>
			</div>
		</main>
		<form id="composer" class="composer">
			<textarea id="prompt" rows="3" placeholder="Ask Vector anything..." aria-label="Message" disabled></textarea>
			<div class="composer-footer">
				<span class="hint">Enter to send · Shift+Enter for newline</span>
				<button id="send" type="submit" disabled><span>Send</span><span aria-hidden="true">↑</span></button>
			</div>
		</form>
		<div id="status" class="status" role="status">Add an API-compatible model to start chatting.</div>
	</div>
	<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
	}
}

function getNonce(): string {
	let value = '';
	const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		value += characters.charAt(Math.floor(Math.random() * characters.length));
	}
	return value;
}
