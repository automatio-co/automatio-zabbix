"""Puts webhook.js into the media type that Zabbix imports: python3 build.py"""
import pathlib
import textwrap

here = pathlib.Path(__file__).parent
script = textwrap.indent((here / "webhook.js").read_text(), " " * 8, lambda line: True).replace("        \n", "        \n")
template = (here / "media_automatio.template.yaml").read_text()
(here / "media_automatio.yaml").write_text(template.replace("        @@SCRIPT@@\n", script))
