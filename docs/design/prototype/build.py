import argparse
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DESIGN = ROOT.parent


def to_route(markup, selector, route, params=""):
    pattern = re.compile(r"<button\b[^>]*\b" + selector + r"[^>]*>")

    def replace(match):
        button = re.sub(r'\s+(data-role|data-event-action|data-rating-toggle|aria-expanded|aria-controls)(?:="[^"]*")?', "", match[0])
        extras = f' data-go="{route}"'
        if params:
            extras += f' data-params="{params}"'
        return button[:-1] + extras + ">"

    markup, count = pattern.subn(replace, markup)
    if count != 1:
        raise ValueError(f"Expected one homepage button for {selector}, found {count}")
    return markup


def homepage():
    frozen = (DESIGN / "home-v1.fragment.html").read_text()
    markup, separator, _ = frozen.rpartition("<script>")
    if not separator:
        raise ValueError("The frozen homepage is missing its script")
    # Adapt the reviewed homepage to route into dedicated screens. The frozen file is untouched.
    markup = re.sub(r'\n\s*<section class="(?:create-panel|event-extra|intent)"[^>]*>.*?</section>',
                    "", markup, flags=re.S)
    markup = re.sub(r'\n\s*<p class="rating-detail"[^>]*>.*?</p>', "", markup)
    markup = markup.replace(
        '<span aria-hidden="true">→</span>',
        '<i class="p-icon p-icon--small" data-lucide="arrow-right" aria-hidden="true"></i>',
    )
    markup = markup.replace("    display:grid; justify-items:center; padding:14px 3px;\n", "", 1)
    markup = re.sub(r'(?m)^  #ogj-roles \.(?:device|native(?: strong)?|capsule(?: i)?) \{[^\n]+\}\n', "", markup)
    markup = markup.replace('<div id="ogj-roles" class="viz-dotted-background">', '<div id="ogj-roles">', 1)
    markup = markup.replace('<article class="device"', '<article', 1)
    markup = re.sub(r'\n    <header class="native">[^\n]+</header>', "", markup, count=1)
    markup, count = re.subn(r'\n[ \t]*<button\b[^>]*\bdata-role="account"[^>]*>我的</button>', "", markup)
    if count != 1:
        raise ValueError("Expected one inline account button on the frozen homepage")
    for role, route, params in [
        ("organizer", "create", ""),
        ("partner", "provider", ""),
        ("browse-sponsor", "directory", "category=sponsor"),
        ("browse-media", "directory", "category=media"),
        ("browse-venue", "directory", "category=venue"),
    ]:
        markup = to_route(markup, f'data-role="{role}"', route, params)
    for key in ("actionlink", "sponsor-a", "sponsor-b", "sponsor-c", "media-a", "media-b", "venue-a"):
        markup = to_route(markup, f'data-role="{key}"', "partner", f"partner={key}")
    for city, code in (("上海", "shanghai"), ("深圳", "shenzhen"), ("北京", "beijing")):
        start = markup.index(f'data-city="{city}"')
        tail = markup[start:]
        next_entry = tail.find('class="event-entry"', 1)
        end = start + (next_entry if next_entry != -1 else tail.index('id="ogj-resources-title"'))
        snippet = markup[start:end]
        snippet = to_route(snippet, 'aria-controls="ogj-' + code + '-signup"', "signup", "event=" + code)
        snippet = to_route(snippet, 'aria-controls="ogj-' + code + '-info"', "event", "event=" + code)
        snippet = to_route(snippet, 'aria-controls="ogj-' + code + '-rating"', "rating", "event=" + code)
        for label, pattern in [
            ("eventHost", r'(<dd class="host-credit">)<span>([^<]+)</span>'),
            ("eventSponsor", r'(<dt>赞助方</dt><dd>)([^<]+)'),
        ]:
            replacement = (r'\1<span class="p-credit"><span class="p-credit-logo" aria-hidden="true" '
                           f'data-credit-logo="{label}" hidden></span><span>' r'\2</span></span>')
            snippet, count = re.subn(pattern, replacement, snippet)
            if count != 1:
                raise ValueError(f"Expected one {label} for {city}, found {count}")
        markup = markup[:start] + snippet + markup[end:]
    return markup


def assemble():
    theme = (ROOT / "theme.css").read_text() + "\n" + (ROOT / "icons.css").read_text()
    nav = (ROOT / "navigation.js").read_text()
    pages = "\n".join((ROOT / "pages" / name).read_text() for name in
                      ("events.html", "organizer.html", "organizer-access.html", "directory.html", "provider.html"))
    shell = f"""
  <div class="p-wrap viz-dotted-background">
    <article class="p-device" aria-labelledby="ogj-screen-title">
      <header class="p-navigation">
        <button class="p-back" type="button" data-back aria-label="返回上一页" hidden><i class="p-icon p-icon--small" data-lucide="chevron-left" aria-hidden="true"></i>返回</button>
        <h1 class="p-route-focus" id="ogj-screen-title" tabindex="-1">OpenGameJams</h1>
        <span class="p-capsule" aria-hidden="true">•••<i></i>◎</span>
      </header>
      <div class="p-viewport" role="region" aria-labelledby="ogj-screen-title">
{homepage()}
        <div class="p-screen-body" hidden></div>
      </div>
      <nav class="p-main-tabs" aria-label="底部导航">
        <button type="button" data-main-tab="home" aria-current="page">
          <i class="p-icon" data-lucide="calendar-days" aria-hidden="true"></i>活动
        </button>
        <button type="button" data-main-tab="directory">
          <i class="p-icon" data-lucide="layout-grid" aria-hidden="true"></i>资源
        </button>
        <button type="button" data-main-tab="account">
          <i class="p-icon" data-lucide="user-round" aria-hidden="true"></i>我的
        </button>
      </nav>
      <div class="p-safe-area" aria-hidden="true"></div>
    </article>
  </div>"""
    fragment = f'<style>{theme}</style>\n<div id="ogj-prototype">\n{shell}\n{pages}\n</div>\n<script>{nav}</script>\n'
    routes = re.findall(r'data-screen="([^"]+)"', pages)
    if len(routes) != len(set(routes)):
        raise ValueError("Duplicate prototype page name")
    references = set(re.findall(r'data-(?:go|form-go|main-tab)="([^"]+)"', fragment))
    missing = references - set(routes) - {"home"}
    if missing:
        raise ValueError(f"Missing prototype page definitions: {sorted(missing)}")
    if len(fragment.encode()) >= 1_000_000:
        raise ValueError("Prototype fragment exceeds inline preview size")
    return fragment


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fragment", type=Path, help="Also write the inline visualization fragment")
    args = parser.parse_args()
    fragment = assemble()
    standalone = '<!doctype html>\n<html lang="zh-Hans">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenGameJams 交互原型</title><style>body{margin:0;background:#eee9dd}</style></head>\n<body>\n'
    (DESIGN / "open-game-jams-prototype.html").write_text(standalone + fragment + "</body>\n</html>\n")
    if args.fragment:
        args.fragment.write_text(fragment)


if __name__ == "__main__":
    main()
