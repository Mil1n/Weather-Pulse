"""Entry-point regression test with synthetic weather (no external service required).
Run with BASE_URL, optional CHROMIUM_PATH and playwright installed.
"""
import json
import os
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:5173/")
now = datetime.now(timezone.utc).replace(tzinfo=None, second=0, microsecond=0)
start = now.replace(hour=0, minute=0)
hourly = [(start+timedelta(hours=i)).isoformat(timespec='minutes') for i in range(336)]
daily = [x[:10] for x in hourly[::24]]
weather = {
    'timezone':'UTC','current':{'time':now.isoformat(timespec='minutes'),'temperature_2m':-4,'relative_humidity_2m':75,'apparent_temperature':-6,'weather_code':73,'surface_pressure':1015,'wind_speed_10m':45,'wind_direction_10m':180,'visibility':8000,'cloud_cover':95,'precipitation':1.2,'is_day':0},
    'hourly':{'time':hourly, **{k:[v]*len(hourly) for k,v in {'temperature_2m':-4,'apparent_temperature':-6,'weather_code':73,'precipitation_probability':85,'precipitation':1.2,'rain':0,'snowfall':0.8,'uv_index':0,'wind_speed_10m':45,'wind_gusts_10m':55,'surface_pressure':1015,'is_day':0}.items()}},
    'daily':{'time':daily, **{k:[v]*len(daily) for k,v in {'weather_code':73,'temperature_2m_max':0,'temperature_2m_min':-6,'precipitation_probability_max':85,'uv_index_max':1,'wind_speed_10m_max':45,'wind_gusts_10m_max':55,'precipitation_sum':9,'rain_sum':0,'snowfall_sum':6}.items()},'sunrise':[f'{d}T08:00' for d in daily],'sunset':[f'{d}T16:00' for d in daily]}
}
place={'name':'Тестоград','latitude':52.5,'longitude':13.4,'country':'Тест'}
def seed(page):
    page.add_init_script('''(function(){if(localStorage.getItem('fixture-seeded'))return;
      const place = %s, weather=%s;
      localStorage.setItem('weatherPulseRecent', JSON.stringify([place]));
      localStorage.setItem('weatherPulseFavorites', JSON.stringify([place]));
      localStorage.setItem('weatherPulseForecast:'+place.name+'|'+place.latitude+'|'+place.longitude,JSON.stringify({weather,airQuality:null,savedAt:Date.now()}));
      localStorage.setItem('fixture-seeded','true');
    })()'''%(json.dumps(place,ensure_ascii=False),json.dumps(weather)))
def tabs(page):
    for name in ['history','trip','confidence','alerts','effects']:
        page.locator('#intel-tab-'+name).click()
        expect(page.locator('#intel-'+name)).to_be_visible()
        expect(page.locator('#intel-tab-'+name)).to_have_attribute('aria-selected','true')
        assert page.locator('#intel-'+name).inner_text().strip(), name
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2'), name
    page.locator('#intel-tab-effects').press('Home')
    expect(page.locator('#intel-history')).to_be_visible()
    page.locator('#intel-tab-history').press('ArrowRight')
    expect(page.locator('#intel-trip')).to_be_visible()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (320,390,1440):
        ctx=browser.new_context(viewport={'width':width,'height':900})
        page=ctx.new_page()
        errors=[];external=[]
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.on('request',lambda req: external.append(req.url) if req.url.startswith('https://') else None)
        page.route('https://**/*',lambda route:route.abort())
        seed(page)
        page.goto(BASE)
        expect(page.locator('#weatherCard')).to_be_visible()
        expect(page.locator('#cityName')).to_contain_text(place['name'])
        expect(page.locator('#temperature')).to_contain_text('°C')
        page.locator('#imperialBtn').click()
        expect(page.locator('#temperature')).to_contain_text('°F')
        page.locator('#metricBtn').click()
        tabs(page)
        expect(page.locator('#intel-alert-summary')).to_contain_text('Совпадений')
        page.locator('#intel-tab-alerts').click()
        checks=page.locator('#intel-alerts input[type=checkbox]')
        assert checks.count()==5
        for check in checks.all(): check.uncheck()
        expect(page.locator('#intel-alert-summary')).to_be_hidden()
        page.locator('#intel-alerts').get_by_role('button',name='Стандартные пороги').click()
        expect(page.locator('#intel-alert-summary')).to_be_visible()
        page.locator('#intel-tab-effects').click()
        layer=page.locator('.wp-effects-layer')
        expect(layer).to_have_attribute('data-effect','snow')
        expect(layer).to_have_attribute('data-daylight','night')
        expect(layer).to_be_visible()
        page.locator('.wp-effects-pause').click()
        expect(layer).to_have_attribute('data-motion','paused')
        page.locator('.wp-effects-pause').click()
        page.locator('.wp-effects-toggle').click()
        expect(layer).to_be_hidden()
        page.locator('.wp-effects-toggle').click()
        expect(layer).to_be_visible()
        assert not external, f'Unexpected external data transmission {external}'
        assert not errors, errors
        page.evaluate('navigator.serviceWorker.ready')
        page.wait_for_function('navigator.serviceWorker.controller !== null')
        ctx.set_offline(True)
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#cityName')).to_contain_text(place['name'])
        tabs(page)
        assert not errors, errors
        ctx.close()
        print(f'{width}px: old forecast, unit switch, 5 panels, keyboard, offline, no network on startup passed')
    # Fresh browser with no location: all Intelligence tools remain reachable.
    ctx=browser.new_context(viewport={'width':390,'height':844})
    page=ctx.new_page()
    page.goto(BASE)
    expect(page.locator('#weatherCard')).to_be_hidden()
    tabs(page)
    ctx.close()
    browser.close()
