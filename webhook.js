// Hands a Zabbix problem to an Automatio agent and brings the answer back to the event.
// First call for an event: starts the task and tags the event with its ID.
// Every later call (next step of the action, or the recovery): fetches the answer and adds it to the event.
var KEYS = 'https://automatio.ai/integrations?tab=api-keys';
var REASONS = {
	401: 'The API key is wrong or was deleted. Create one at ' + KEYS,
	402: 'No credits are left, or the key has reached its limit. See https://automatio.ai/pricing',
	403: 'This key may not run tasks. Tick "Agent runs" for it at ' + KEYS,
	404: 'No task with this ID belongs to the key.',
	429: 'Too many calls in a short time, or the key has reached its limit for today.'
};
var MESSAGE_LIMIT = 2000; // Zabbix takes 2048 characters in a message of an event.

function log(text) {
	Zabbix.log(4, '[ Automatio Webhook ] ' + text);
}

// A macro that Zabbix could not fill in arrives as "{...}" or "*UNKNOWN*".
function filled(value) {
	value = String(value === undefined || value === null ? '' : value).trim();
	return /^\{[$#A-Z].*\}$/.test(value) || value === '*UNKNOWN*' ? '' : value;
}

function hash(text) {
	var value = 5381;
	for (var i = 0; i < text.length; i++) {
		value = ((value * 33) ^ text.charCodeAt(i)) >>> 0;
	}
	return value.toString(16);
}

function call(params, method, url, token, body) {
	var request = new HttpRequest({ SSLVerifyPeer: true, SSLVerifyHost: true });
	if (filled(params.http_proxy)) {
		request.setProxy(filled(params.http_proxy));
	}
	request.addHeader('Content-Type: application/json');
	request.addHeader('Authorization: Bearer ' + token);
	var text = method === 'GET' ? request.get(url) : request.post(url, JSON.stringify(body));
	var answer = null;
	try {
		answer = JSON.parse(text);
	}
	catch (error) {
	}
	return { status: request.getStatus(), body: answer };
}

function automatio(params, method, path, body) {
	var answer = call(params, method, params.api_url.replace(/\/+$/, '') + path, filled(params.api_key), body);
	if (answer.status >= 200 && answer.status < 300 && answer.body) {
		return answer.body;
	}
	var said = answer.body && typeof answer.body.error === 'string' ? answer.body.error : '';
	throw said || REASONS[answer.status] || "The call failed on Automatio's side (" + answer.status + '). Try again later.';
}

function addToEvent(params, text) {
	var answer = call(params, 'POST', filled(params.zabbix_url).replace(/\/+$/, '') + '/api_jsonrpc.php', filled(params.zabbix_token), {
		jsonrpc: '2.0',
		method: 'event.acknowledge',
		params: { eventids: [params.event_id], action: 4, message: text },
		id: 1
	});
	if (!answer.body || answer.body.error || !answer.body.result) {
		throw 'The answer could not be added to the event. Check {$' + 'ZABBIX.URL} and the token in {$' + 'AUTOMATIO.ZABBIX.TOKEN}. '
			+ (answer.body && answer.body.error ? answer.body.error.data || answer.body.error.message : 'Status ' + answer.status);
	}
}

function link(id) {
	return 'https://automatio.ai/chat/' + id;
}

function start(params) {
	if (!filled(params.task)) {
		throw 'The message is empty. It is the task for the agent.';
	}
	var task = automatio(params, 'POST', '/agent', {
		goal: params.task,
		// The same event and text never start a second task, also when Zabbix repeats a failed call.
		idempotencyKey: 'zabbix-' + params.event_id + '-' + hash(filled(params.zabbix_url) + '\n' + params.task)
	});
	log('Task ' + task.jobId + ' started for event ' + params.event_id);
	return { __automatio_task: task.jobId, __automatio_link: link(task.jobId) };
}

function fetchAnswer(params, id) {
	if (!filled(params.zabbix_token) || !filled(params.zabbix_url)) {
		log('No Zabbix token is set, so the answer stays in Automatio: ' + link(id));
		return {};
	}
	var task = automatio(params, 'GET', '/agent/' + encodeURIComponent(id));
	if (task.status === 'running') {
		log('Task ' + id + ' still runs');
		return {};
	}
	var end = '\n\n' + link(id);
	var text;
	if (task.status === 'awaiting_input') {
		text = 'Automatio has a question before it can go on. Answer it here:';
	}
	else if (task.status !== 'completed') {
		text = 'The Automatio task ended as ' + task.status + '.';
	}
	else if (task.resultWithheld) {
		text = 'The answer is shown in Automatio only, because the task may have used your Google data.';
	}
	else {
		text = 'Automatio: ' + (filled(task.result) || 'The task ended without an answer.');
		if (task.stoppedEarly) {
			end = '\n\nThe task ended early, so the answer may not be complete.' + end;
		}
	}
	if (text.length + end.length > MESSAGE_LIMIT) {
		end = ' [...]' + end;
		text = text.slice(0, MESSAGE_LIMIT - end.length);
	}
	addToEvent(params, text + end);
	log('Task ' + id + ' ended as ' + task.status + ', credits spent: ' + task.creditsSpent);
	return { __automatio_answered: 'yes' };
}

try {
	var params = JSON.parse(value);
	var tags = {};
	if (!filled(params.api_key)) {
		throw 'There is no API key. Create one at ' + KEYS + ' and save it in the global macro {$' + 'AUTOMATIO.KEY}.';
	}
	if (params.event_source !== '0') {
		throw 'This media type works with trigger actions only.';
	}
	if (params.event_update_status === '1') {
		// Adding the answer is an update of the event too. Reacting to it would go round in a circle.
		log('Updates of an event are not handed over');
	}
	else if (filled(params.answered)) {
		log('Event ' + params.event_id + ' has its answer already');
	}
	else if (filled(params.task_id)) {
		tags = fetchAnswer(params, filled(params.task_id));
	}
	else if (params.event_value === '1') {
		tags = start(params);
	}
	else {
		log('Event ' + params.event_id + ' was over before a task was started');
	}
	return JSON.stringify({ tags: tags });
}
catch (error) {
	log('Failed: ' + error);
	throw 'Automatio: ' + error;
}
