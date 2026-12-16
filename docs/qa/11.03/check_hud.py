"""Measure the production race overlay in Chromium without loading the game loop."""
import itertools
import os
import re
from pathlib import Path

from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[3] / "dist"
VIEWPORTS = [
    (320, 568), (375, 812), (390, 844), (412, 915), (768, 1024),
    (568, 320), (667, 375), (812, 375), (844, 390), (915, 412), (1024, 768),
]
MEASURE = """([auto, mirrored, expert, safe]) => {
  const root = document.documentElement;
  root.style.cssText = !safe ? '' : innerWidth > innerHeight
    ? '--safe-left:47px;--safe-right:47px;--safe-bottom:21px'
    : '--safe-top:59px;--safe-bottom:34px';
  const controls = document.querySelector('#touch-controls');
  controls.classList.toggle('automatic', auto);
  controls.classList.toggle('mirrored', mirrored);
  document.querySelector('#hud').classList.toggle('expert', expert);
  const elements = document.querySelectorAll(
    '#touch-controls button, .hud-top-left, .hud-top-center, .hud-bottom-right, ' +
    '.minimap-wrap, .gear-box, .pedal-trace, .car-status, .hud-top-right'
  );
  return [...elements].map(el => [
    el.id || el.dataset.touch || el.className, el.tagName === 'BUTTON',
    el.getBoundingClientRect().toJSON()
  ]).filter(([, , rect]) => rect.width);
}"""


def check_layout(rects, width, height):
    for name, button, box in rects:
        if (box["left"] < 0 or box["top"] < 0 or
                box["right"] > width + .25 or box["bottom"] > height + .25):
            yield f"{name} outside viewport"
        if button and min(box["width"], box["height"]) < 44:
            yield f"{name} below 44px"
    for (a, _, r), (b, _, s) in itertools.combinations(rects, 2):
        dx = min(r["right"], s["right"]) - max(r["left"], s["left"])
        dy = min(r["bottom"], s["bottom"]) - max(r["top"], s["top"])
        if dx > .5 and dy > .5:
            yield f"{a} overlaps {b}"


def main():
    html = (DIST / "index.html").read_text(encoding="utf-8")
    css = next((DIST / "assets").glob("*.css")).read_text(encoding="utf-8")
    count = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        page = browser.new_page(has_touch=True)
        page.set_content(re.sub(r'<script type="module".*?</script>|<link rel="stylesheet".*?>', '', html))
        page.add_style_tag(content=css)
        page.evaluate("""async () => {
          document.documentElement.classList.add('touch-device');
          document.querySelectorAll('.screen').forEach(el => el.remove());
          document.querySelector('#hud').classList.remove('hidden');
          document.querySelector('#touch-controls').classList.remove('hidden');
          document.querySelector('#hud-speed').textContent = '318';
          document.querySelector('#hud-time').textContent = '1:08.504';
          document.querySelector('#app').classList.add('race-active');
          await document.fonts.ready;
        }""")
        for width, height in VIEWPORTS:
            page.set_viewport_size(dict(width=width, height=height))
            for flags in itertools.product((False, True), repeat=4):
                rects = page.evaluate(MEASURE, flags)
                names = {name for name, _, _ in rects}
                required = {'touch-camera', 'touch-pause', 'hud-top-left', 'hud-bottom-right',
                            'hud-top-center', 'minimap-wrap', 'down', 'boost', 'drift', 'left', 'right'}
                if not flags[0]:
                    required.add('up')
                if flags[2]:
                    required.add('gear-box')
                if not required <= names:
                    raise AssertionError(f"Missing elements {required - names}")
                issues = list(check_layout(rects, width, height))
                if issues:
                    raise AssertionError(f"{width}x{height} {flags} {issues}")
                count += 1
        browser.close()
    print(f"{count} HUD layouts passed")


if __name__ == "__main__":
    main()
