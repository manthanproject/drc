# python3 dev/rig/shot.py /tickets out.png [n] [--pc]   (n = open the nth ticket). Needs playwright + Chrome.
import os, sys
from playwright.sync_api import sync_playwright
args = [a for a in sys.argv[1:] if a != '--pc']
tok = open(os.path.join(os.environ.get('DRC_RIG_DIR', '/tmp/drc-rig'), 'cookie.txt')).read().strip()
size = {'width': 1440, 'height': 900} if '--pc' in sys.argv else {'width': 390, 'height': 1100}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    c = b.new_context(viewport=size, device_scale_factor=2)
    c.add_cookies([{'name': 'drc_session', 'value': tok, 'url': 'http://127.0.0.1:5173'}])
    pg = c.new_page(); pg.goto('http://127.0.0.1:5173' + args[0]); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(800)
    if len(args) > 2: pg.locator('button.trow').nth(int(args[2]) - 1).click(); pg.wait_for_timeout(500)
    pg.screenshot(path=args[1]); b.close()
