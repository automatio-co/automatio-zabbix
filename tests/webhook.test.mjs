// The script of the media type against a made-up HttpRequest: node --test tests/webhook.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const script = readFileSync(new URL("../webhook.js", import.meta.url), "utf8");
const problem = {
	api_key: "test-key", api_url: "https://automatio.test/api/v1", task: "Why is the disk full?", event_id: "17", event_source: "0", event_value: "1",
	event_update_status: "0", task_id: "{EVENT.TAGS.__automatio_task}", answered: "*UNKNOWN*", zabbix_url: "https://zabbix.test/", zabbix_token: "test-token", http_proxy: "",
};

function run(params, ...answers) {
	const calls = [];
	class HttpRequest {
		constructor(options) { this.options = options; this.headers = []; }
		addHeader(header) { this.headers.push(header); }
		setProxy(proxy) { this.proxy = proxy; }
		getStatus() { return this.status; }
		send(method, url, body) {
			calls.push({ method, url, body: body && JSON.parse(body), headers: this.headers, proxy: this.proxy, options: this.options });
			const [status, answer] = answers.shift();
			this.status = status;
			return typeof answer === "string" ? answer : JSON.stringify(answer);
		}
		get(url) { return this.send("GET", url); }
		post(url, body) { return this.send("POST", url, body); }
	}
	const result = JSON.parse(new Function("value", "Zabbix", "HttpRequest", script)(JSON.stringify({ ...problem, ...params }), { log() {} }, HttpRequest));
	return { tags: result.tags, calls };
}
const added = [200, { result: { eventids: ["17"] } }];

test("a new problem starts a task", () => {
	const { tags, calls } = run({}, [202, { jobId: "abc", status: "running" }]);
	assert.deepEqual(tags, { __automatio_task: "abc", __automatio_link: "https://automatio.ai/chat/abc" });
	assert.equal(calls[0].url, "https://automatio.test/api/v1/agent");
	assert.equal(calls[0].body.goal, problem.task);
	assert.ok(calls[0].headers.includes("Authorization: Bearer test-key"));
	assert.deepEqual(calls[0].options, { SSLVerifyPeer: true, SSLVerifyHost: true });
	const key = (params) => run(params, [202, { jobId: "abc" }]).calls[0].body.idempotencyKey;
	assert.equal(key({}), key({}));
	assert.notEqual(key({}), key({ task: "Something else" }));
	assert.notEqual(key({}), key({ event_id: "18" }));
	assert.notEqual(key({}), key({ zabbix_url: "https://other.test" }));
});

test("the next step adds the answer to the event", () => {
	const { tags, calls } = run({ task_id: "abc" }, [200, { status: "completed", result: "Clear the log.", creditsSpent: 4 }], added);
	assert.deepEqual(tags, { __automatio_answered: "yes" });
	assert.equal(calls[1].url, "https://zabbix.test/api_jsonrpc.php");
	assert.deepEqual(calls[1].body.params, { eventids: ["17"], action: 4, message: "Automatio: Clear the log.\n\nhttps://automatio.ai/chat/abc" });
	assert.ok(calls[1].headers.includes("Authorization: Bearer test-token"));
});

test("the recovery fetches the answer too, and starts nothing", () => {
	assert.equal(run({ task_id: "abc", event_value: "0" }, [200, { status: "completed", result: "x" }], added).calls.length, 2);
	assert.deepEqual(run({ event_value: "0" }), { tags: {}, calls: [] });
});

test("nothing happens while the task runs, after the answer, without a Zabbix token and on updates", () => {
	assert.deepEqual(run({ task_id: "abc" }, [200, { status: "running" }]).tags, {});
	assert.equal(run({ task_id: "abc", answered: "yes" }).calls.length, 0);
	assert.equal(run({ task_id: "abc", zabbix_token: "{$AUTOMATIO.ZABBIX.TOKEN}" }).calls.length, 0);
	assert.equal(run({ event_update_status: "1" }).calls.length, 0);
});

test("other ends are told", () => {
	const said = (task) => run({ task_id: "abc" }, [200, task], added).calls[1].body.params.message;
	assert.match(said({ status: "failed" }), /ended as failed/);
	assert.match(said({ status: "awaiting_input" }), /has a question/);
	assert.match(said({ status: "completed", resultWithheld: true }), /in Automatio only/);
	assert.match(said({ status: "completed", result: "x", stoppedEarly: "budget" }), /may not be complete/);
	assert.match(said({ status: "completed", result: "" }), /without an answer/);
	const long = said({ status: "completed", result: "ü".repeat(9000), stoppedEarly: "budget" });
	assert.equal(long.length, 2000);
	assert.match(long, /\[\.\.\.\]\n\nThe task ended early.*\n\nhttps:\/\/automatio\.ai\/chat\/abc$/);
});

test("errors say what to do", () => {
	assert.throws(() => run({ api_key: "{$AUTOMATIO.KEY}" }), /There is no API key/);
	assert.throws(() => run({ event_source: "3" }), /trigger actions only/);
	assert.throws(() => run({ task: "" }), /message is empty/);
	assert.throws(() => run({}, [401, {}]), /API key is wrong/);
	assert.throws(() => run({}, [402, { error: "API key budget exhausted" }]), /API key budget exhausted/);
	assert.throws(() => run({}, [502, "<html>"]), /Automatio's side \(502\)/);
	assert.throws(() => run({ task_id: "abc" }, [200, { status: "completed", result: "x" }], [200, { error: { message: "Invalid", data: "Not authorized." } }]), /AUTOMATIO\.ZABBIX\.TOKEN.*Not authorized/);
});

test("the proxy is used", () => {
	assert.equal(run({ http_proxy: "http://proxy:3128" }, [202, { jobId: "abc" }]).calls[0].proxy, "http://proxy:3128");
});

test("the media type holds the same script", () => {
	const yaml = readFileSync(new URL("../media_automatio.yaml", import.meta.url), "utf8");
	const lines = yaml.split("\n");
	const from = lines.indexOf("      script: |") + 1;
	const to = lines.indexOf("      timeout: 60s");
	assert.equal(lines.slice(from, to).map((line) => line.slice(8)).join("\n").trimEnd(), script.trimEnd());
});
