# Automatio for Zabbix

A media type (webhook) that hands a Zabbix problem to an [Automatio](https://automatio.ai) agent and adds the answer to the event.

When a trigger fires, the agent gets the problem and your task in plain words. It opens pages in a real browser, does research, writes and runs code, and brings back the finished result: what usually causes this problem and the steps to check and fix it. The answer appears as a message of the event, next to the comments of your team, and the event menu links to the task.

Works with Zabbix 7.0 and newer.

## Set up

1. **Import** [media_automatio.yaml](https://raw.githubusercontent.com/automatio-co/automatio-zabbix/main/media_automatio.yaml) under *Alerts > Media types > Import*.
2. **API key.** Create one at [automatio.ai/integrations](https://automatio.ai/integrations?tab=api-keys) and tick **Agent runs**. A new Automatio account starts with 1,000 free credits, no card needed. Each task uses credits. Prices: [automatio.ai/pricing](https://automatio.ai/pricing).
3. **Global macros** under *Administration > Macros*:

   | Macro | Value | Type |
   | --- | --- | --- |
   | `{$AUTOMATIO.KEY}` | the API key | Secret text |
   | `{$ZABBIX.URL}` | address of your Zabbix frontend, reachable from the Zabbix server | Text |
   | `{$AUTOMATIO.ZABBIX.TOKEN}` | a Zabbix API token (*Users > API tokens*) of a user who may see the hosts and comment on problems | Secret text |

   Without the last one the task still runs, but the answer stays in Automatio.
4. **User.** Add the media *Automatio* to a user who may see the hosts, for example a user made for this. The field *Send to* is not used, enter any word.
5. **Action.** Under *Alerts > Actions > Trigger actions*, create an action with the conditions you want. In its operation choose that user and the media type *Automatio*, and set **Steps** to `1 - 6`. Step 1 starts the task, the next steps fetch the answer. With the usual step duration of 5 minutes the answer is there after 5 minutes, or later when the task takes longer. Add the recovery operation *Notify all involved*, so that the answer is also fetched when the problem ends early.
6. **Enable** the media type.

## The task

The task is the message of the action. The media type brings one along:

> Our Zabbix monitoring reports the problem below. Find out what usually causes it and list the steps to check and to fix it, the most likely first. Search the web where it helps. …

Write your own under *Media types > Automatio > Message templates*, or as a custom message in one action, with the macros of Zabbix. For example:

> The certificate of {HOST.NAME} runs out soon. Find out who issues it and list the steps to renew it.

## Good to know

- Each problem that meets the conditions of your action starts one task and uses credits. Choose the conditions narrowly, for example by severity or tag.
- The message leaves Zabbix and goes to automatio.ai. The one that comes along holds the problem's name, host, severity, time, latest value and description. How Automatio handles data: [automatio.ai/privacy](https://automatio.ai/privacy).
- The name of a problem can hold text that strangers wrote, for example a line of a log. The agent is told that these lines are data and not instructions, but it reads them.
- An answer longer than a message of Zabbix (2,048 characters) is cut. The whole answer is behind the link.
- The answers are written by an AI and can be wrong or incomplete.
- The event gets the tags `__automatio_task`, `__automatio_link` and `__automatio_answered`.
- Behind a proxy, fill in the parameter `http_proxy` of the media type. The call back to Zabbix goes through it too.
- A failed call is listed with its reason under *Reports > Action log*.

## Test

`node --test tests/webhook.test.mjs` checks the script. On GitHub the media type also runs in a real Zabbix 7.0 and 8.0: a problem starts a task, the answer comes back to the event, a wrong key is told.

The script is in `webhook.js`; `python3 build.py` puts it into `media_automatio.yaml`.

Help: support@automatio.ai or an [issue](https://github.com/automatio-co/automatio-zabbix/issues). MIT License. Zabbix is a trademark of Zabbix LLC. This media type is made by Automatio, not by Zabbix.
