/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Vector contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { VectorChatViewProvider } from './vectorChatViewProvider';

export function activate(context: vscode.ExtensionContext): void {
	const provider = new VectorChatViewProvider(context);

	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(VectorChatViewProvider.viewType, provider, {
			webviewOptions: { retainContextWhenHidden: true }
		}),
		vscode.commands.registerCommand('vectorChat.open', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.vectorChat');
		}),
		vscode.commands.registerCommand('vectorChat.addModel', () => provider.addModel())
	);
}

export function deactivate(): void {
	// All extension resources are disposed through the extension context.
}
