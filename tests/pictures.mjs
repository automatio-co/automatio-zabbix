// Pictures of the media type at work. Run after tests/in_zabbix.py.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const base = "http://localhost:8080";
await page.goto(base);
await page.fill("input[name=name]", "Admin");
await page.fill("input[name=password]", "zabbix");
await page.click("#enter");
await page.waitForTimeout(3000);
const shot = async (name, url) => {
	await page.goto(base + url);
	await page.waitForTimeout(3000);
	await page.screenshot({ path: `out/${name}.png` });
};
await shot("event", readFileSync("out/event", "utf8"));
await shot("media-type", "/zabbix.php?action=mediatype.list&filter_name=Automatio&filter_set=1");
await shot("problems", "/zabbix.php?action=problem.view&show=2&filter_set=1");
await page.getByText("Disk is almost full").first().click();
await page.waitForTimeout(1500);
await page.screenshot({ path: "out/menu.png" });
await browser.close();
