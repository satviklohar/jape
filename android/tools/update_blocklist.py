#!/usr/bin/env python3
"""
Builds app/src/main/assets/blocklist.txt from EasyList + EasyPrivacy.

Licence: EasyList and EasyPrivacy are dual-licensed GPLv3 / Creative Commons Attribution-ShareAlike
3.0 (https://easylist.to/pages/licence.html). Jape uses them under CC BY-SA 3.0, so the generated
domain list is also CC BY-SA 3.0 and they are credited in Settings → About → Licences.

Only whole-domain rules are kept, because Jape blocks by hostname in shouldInterceptRequest:
  ||example.com^                -> blocked everywhere              (line: "example.com")
  ||example.com^$third-party    -> blocked when loaded by other sites (line: "example.com 3p")
  ||example.com^$script,image   -> treated as ||example.com^ (request types are not distinguished)
Domains that the lists un-block everywhere (@@||example.com^ without domain=) are left out.

Usage: python3 tools/update_blocklist.py [easylist.txt easyprivacy.txt]  (downloads when omitted)
"""
import datetime
import os
import re
import sys
import urllib.request

SOURCES = {
    "EasyList": "https://easylist.to/easylist/easylist.txt",
    "EasyPrivacy": "https://easylist.to/easylist/easyprivacy.txt",
}
DOMAIN = r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+"
BLOCK = re.compile(r"^\|\|(" + DOMAIN + r")\^(?:\$(.*))?$")
# Request-type options are dropped (Jape blocks every subresource from a listed domain); rules with
# any other option (domain=, popup, csp=, redirect=, first-party, ...) are skipped.
TYPE_OPTIONS = {"script", "image", "stylesheet", "xmlhttprequest", "xhr", "subdocument", "frame", "media",
                "font", "object", "ping", "websocket", "other", "important", "all"}
THIRD_PARTY = {"third-party", "3p"}
ALLOW = re.compile(r"^@@\|\|(" + DOMAIN + r")\^(?:\$(.*))?$")


def read(name, path=None):
    if path:
        with open(path, encoding="utf-8") as f:
            return f.read()
    with urllib.request.urlopen(SOURCES[name], timeout=60) as r:
        return r.read().decode("utf-8")


def main():
    paths = sys.argv[1:3] if len(sys.argv) >= 3 else [None, None]
    everywhere, third_party, allowed, versions = set(), set(), set(), []
    for name, path in zip(SOURCES, paths):
        text = read(name, path)
        m = re.search(r"^! Version: (\S+)", text, re.M)
        versions.append(f"{name} {m.group(1) if m else 'unknown'}")
        for line in text.splitlines():
            line = line.strip().lower()
            b = BLOCK.match(line)
            if b:
                opts = set(filter(None, (b.group(2) or "").split(",")))
                if opts <= TYPE_OPTIONS | THIRD_PARTY:
                    (third_party if opts & THIRD_PARTY else everywhere).add(b.group(1))
                continue
            a = ALLOW.match(line)
            if a and "domain=" not in (a.group(2) or ""):
                allowed.add(a.group(1))
    everywhere -= allowed
    third_party -= allowed | everywhere
    out = os.path.join(os.path.dirname(__file__), "..", "app", "src", "main", "assets", "blocklist.txt")
    with open(out, "w", encoding="utf-8") as f:
        f.write("# Jape ad & tracker blocklist (domains), generated "
                + datetime.date.today().isoformat() + " from " + ", ".join(versions) + ".\n")
        f.write("# Source: EasyList and EasyPrivacy by The EasyList authors (https://easylist.to/),\n")
        f.write("# licensed CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). This derived list is CC BY-SA 3.0.\n")
        for d in sorted(everywhere):
            f.write(d + "\n")
        for d in sorted(third_party):
            f.write(d + " 3p\n")
    print(f"{len(everywhere)} domains + {len(third_party)} third-party-only -> {os.path.normpath(out)}")


if __name__ == "__main__":
    main()
