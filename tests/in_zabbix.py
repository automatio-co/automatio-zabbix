"""Runs the media type in a real Zabbix (tests/docker-compose.yml) with a stand-in for Automatio."""
import http.server
import json
import pathlib
import threading
import time
import urllib.request

WEB = "http://localhost:8080/api_jsonrpc.php"
ANSWER = "Most likely old log files fill the disk.\n1. Run df -h and du -sh /var/log/* to see what is large.\n2. Clear old journals: journalctl --vacuum-time=7d\n3. Check that logrotate runs every day."
seen = []


class Automatio(http.server.BaseHTTPRequestHandler):
    looks = 0

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_call(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        seen.append((self.command, self.path, body))
        if self.headers["Authorization"] != "Bearer test-key":
            return self.reply(401, {})
        if self.command == "POST":
            return self.reply(202, {"jobId": "example-1", "status": "running"})
        Automatio.looks += 1
        if Automatio.looks == 1:
            return self.reply(200, {"status": "running"})
        self.reply(200, {"status": "completed", "result": ANSWER, "creditsSpent": 21})

    do_GET = do_POST = handle_call

    def log_message(self, *args):
        pass


token = None


def zabbix(method, params):
    headers = {"Content-Type": "application/json-rpc"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(WEB, json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": 1}).encode(), headers)
    answer = json.load(urllib.request.urlopen(request, timeout=60))
    assert "error" not in answer, (method, answer)
    return answer["result"]


def until(what, look, seconds=240):
    end = time.time() + seconds
    while time.time() < end:
        try:
            found = look()
        except (OSError, ValueError, AssertionError) as error:
            found = None
            last = error
        if found:
            print("ok", what, flush=True)
            return found
        time.sleep(3)
    print("calls:", seen, "alerts:", zabbix("alert.get", {"output": ["status", "error", "esc_step", "retries"]}))
    raise SystemExit(f"FAILED: {what} {locals().get('last', '')}")


threading.Thread(target=http.server.ThreadingHTTPServer(("0.0.0.0", 9900), Automatio).serve_forever, daemon=True).start()
token = until("Zabbix is up", lambda: zabbix("user.login", {"username": "Admin", "password": "zabbix"}))

zabbix("configuration.import", {
    "format": "yaml", "source": pathlib.Path("media_automatio.yaml").read_text(),
    "rules": {"mediaTypes": {"createMissing": True, "updateExisting": True}},
})
media = zabbix("mediatype.get", {"filter": {"name": "Automatio"}, "output": "extend", "selectMessageTemplates": "extend"})[0]
assert media["process_tags"] == "1" and len(media["message_templates"]) == 2
parameters = [{**p, "value": "http://host.docker.internal:9900"} if p["name"] == "api_url" else p for p in media["parameters"]]
zabbix("mediatype.update", {"mediatypeid": media["mediatypeid"], "status": 0, "parameters": parameters})

admin = zabbix("user.get", {"filter": {"username": "Admin"}})[0]["userid"]
made = zabbix("token.create", {"name": "Automatio", "userid": admin})["tokenids"][0]
secret = zabbix("token.generate", [made])[0]["token"]
key_macro = zabbix("usermacro.createglobal", {"macro": "{$AUTOMATIO.KEY}", "value": "old-key", "type": 1})["globalmacroids"][0]
zabbix("usermacro.createglobal", {"macro": "{$AUTOMATIO.ZABBIX.TOKEN}", "value": secret, "type": 1})
zabbix("usermacro.createglobal", {"macro": "{$ZABBIX.URL}", "value": "http://web:8080"})
zabbix("user.update", {"userid": admin, "medias": [{"mediatypeid": media["mediatypeid"], "sendto": "Automatio"}]})

group = zabbix("hostgroup.create", {"name": "Shop"})["groupids"][0]
host = zabbix("host.create", {"host": "web-1", "groups": [{"groupid": group}]})["hostids"][0]
item = zabbix("item.create", {"hostid": host, "name": "Disk used", "key_": "disk.used", "type": 2, "value_type": 0, "units": "%", "trapper_hosts": "0.0.0.0/0"})["itemids"][0]
zabbix("trigger.create", {"description": 'Disk is almost full: "/var" ü', "expression": "last(/web-1/disk.used)>90", "priority": 4, "opdata": "{ITEM.LASTVALUE1}",
                          "comments": "The disk holds the logs of the shop.", "manual_close": 1})
operation = {"operationtype": 0, "opmessage": {"default_msg": 1, "mediatypeid": media["mediatypeid"]}, "opmessage_usr": [{"userid": admin}]}
zabbix("action.create", {"name": "Hand over to Automatio", "eventsource": 0, "esc_period": "60s",
                         "filter": {"evaltype": 0, "conditions": [{"conditiontype": 2, "operator": 0, "value": zabbix("trigger.get", {"hostids": host})[0]["triggerid"]}]},
                         "operations": [{**operation, "esc_step_from": 1, "esc_step_to": 6}],
                         "recovery_operations": [{"operationtype": 11, "opmessage": {"default_msg": 1}}],
                         "update_operations": [{"operationtype": 12, "opmessage": {"default_msg": 1}}]})


def push(value):
    answer = zabbix("history.push", [{"itemid": item, "value": value}])
    if any(row.get("error") for row in answer["data"]):
        print("   ", answer, flush=True)
    return answer["response"] == "success" and not any(row.get("error") for row in answer["data"])


until("the server takes a value", lambda: push(97))


def event():
    found = zabbix("event.get", {"hostids": host, "value": 1, "selectTags": "extend", "select_acknowledges": "extend", "output": "extend"})
    return found and found[0]


failed = until("a wrong key is told", lambda: [a for a in zabbix("alert.get", {"output": "extend"}) if "API key is wrong" in a["error"]])
print("   ", failed[0]["error"][:200])
zabbix("usermacro.updateglobal", {"globalmacroid": key_macro, "value": "test-key"})
until("the event is tagged", lambda: {"tag": "__automatio_task", "value": "example-1"} in event()["tags"])
until("the answer is in the event", lambda: any(ANSWER in a["message"] for a in event()["acknowledges"]), 300)
until("the event is marked as answered", lambda: {"tag": "__automatio_answered", "value": "yes"} in event()["tags"])

starts = [body for method, _, body in seen if method == "POST"]
good = starts[-1]["goal"]
print(good)
for part in ('Problem: Disk is almost full: "/var" ü', "Host: web-1", "Severity: High", "Latest value: 97", "Description: The disk holds the logs of the shop."):
    assert part in good, part
assert len({body["idempotencyKey"] for body in starts}) == 1, "a repeated call has the same key"

time.sleep(130)
calls = len(seen)
push(10)
until("the problem is over", lambda: event()["r_eventid"] != "0")
time.sleep(30)
messages = event()["acknowledges"]
assert len(messages) == 1, messages
assert len(seen) == calls, "nothing is fetched after the answer"
alerts = zabbix("alert.get", {"output": ["status", "error", "esc_step"], "sortfield": "alertid"})
print(alerts)
assert all(alert["status"] in ("0", "1") for alert in alerts if "API key is wrong" not in alert["error"]), alerts
trigger = event()["objectid"]
pathlib.Path("out").mkdir(exist_ok=True)
pathlib.Path("out/event").write_text(f"/tr_events.php?triggerid={trigger}&eventid={event()['eventid']}")
print("all steps passed")
