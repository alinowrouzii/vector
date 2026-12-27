(function () {
	const vscode = acquireVsCodeApi();
	const modelSelect = document.getElementById('model-select');
	const messagesElement = document.getElementById('messages');
	const welcome = document.getElementById('welcome');
	const promptInput = document.getElementById('prompt');
	const sendButton = document.getElementById('send');
	const status = document.getElementById('status');
	const history = [];
	let models = [];
	let selectedModelId = '';
	let activeRequest = null;
	let activeAssistant = null;

	function setStatus(message) { status.textContent = message; }
	function updateControls() {
		const ready = Boolean(selectedModelId);
		promptInput.disabled = !ready || Boolean(activeRequest);
		sendButton.disabled = !ready || Boolean(activeRequest) || !promptInput.value.trim();
	}
	function renderModels(selectedId) {
		const previous = selectedId || selectedModelId || modelSelect.value;
		modelSelect.replaceChildren();
		if (!models.length) {
			const option = document.createElement('option');
			option.value = '';
			option.textContent = 'Add a model to get started';
			modelSelect.append(option);
			selectedModelId = '';
		} else {
			for (const model of models) {
				const option = document.createElement('option');
				option.value = model.id;
				option.textContent = model.name + ' · ' + model.model;
				modelSelect.append(option);
			}
			selectedModelId = models.some(model => model.id === previous) ? previous : models[0].id;
			modelSelect.value = selectedModelId;
		}
		updateControls();
		if (models.length) setStatus('Connected to ' + models.find(model => model.id === selectedModelId).name);
	}
	function appendMessage(role, content) {
		if (welcome && welcome.isConnected) welcome.remove();
		const article = document.createElement('article');
		article.className = 'message ' + role;
		const avatar = document.createElement('div');
		avatar.className = 'avatar';
		avatar.textContent = role === 'user' ? 'You' : 'V';
		const body = document.createElement('div');
		body.className = 'message-body';
		const label = document.createElement('div');
		label.className = 'message-label';
		label.textContent = role === 'user' ? 'You' : 'Vector';
		const text = document.createElement('div');
		text.className = 'message-content';
		text.textContent = content || '';
		body.append(label, text);
		article.append(avatar, body);
		messagesElement.append(article);
		messagesElement.scrollTop = messagesElement.scrollHeight;
		return text;
	}
	function send() {
		const content = promptInput.value.trim();
		if (!content || !selectedModelId || activeRequest) return;
		history.push({ role: 'user', content });
		appendMessage('user', content);
		promptInput.value = '';
		activeAssistant = appendMessage('assistant', '');
		activeRequest = 'pending';
		setStatus('Waiting for model response…');
		updateControls();
		vscode.postMessage({ type: 'send', modelId: selectedModelId, messages: history.slice() });
	}
	document.getElementById('composer').addEventListener('submit', event => { event.preventDefault(); send(); });
	promptInput.addEventListener('input', updateControls);
	promptInput.addEventListener('keydown', event => {
		if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); }
	});
	modelSelect.addEventListener('change', () => {
		selectedModelId = modelSelect.value;
		const model = models.find(item => item.id === selectedModelId);
		setStatus(model ? 'Using ' + model.name + ' · ' + model.model : 'Select a model');
		updateControls();
	});
	document.getElementById('add-model').addEventListener('click', () => vscode.postMessage({ type: 'addModel' }));
	document.getElementById('manage-models').addEventListener('click', () => vscode.postMessage({ type: 'addModel' }));
	document.querySelectorAll('[data-prompt]').forEach(button => button.addEventListener('click', () => {
		promptInput.value = button.dataset.prompt;
		updateControls();
		promptInput.focus();
	}));
	window.addEventListener('message', event => {
		const message = event.data;
		switch (message.type) {
			case 'models':
				models = message.models || [];
				renderModels(message.selectedId);
				break;
			case 'streamStart':
				activeRequest = message.requestId;
				setStatus('Generating…');
				updateControls();
				break;
			case 'streamChunk':
				if (activeAssistant) {
					activeAssistant.textContent += message.content || '';
					messagesElement.scrollTop = messagesElement.scrollHeight;
				}
				break;
			case 'streamEnd':
				if (activeAssistant) history.push({ role: 'assistant', content: activeAssistant.textContent });
				activeRequest = null;
				activeAssistant = null;
				setStatus('Ready');
				updateControls();
				break;
			case 'error':
				if (message.requestId && activeRequest && message.requestId !== activeRequest) break;
				if (activeAssistant && !activeAssistant.textContent) activeAssistant.textContent = 'The request failed.';
				setStatus(message.error || 'The request failed.');
				activeRequest = null;
				activeAssistant = null;
				updateControls();
				break;
		}
	});
	vscode.postMessage({ type: 'ready' });
})();
