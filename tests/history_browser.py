"""Time Machine integration fixture. Run with local WeatherPulse HTTP server.
Usage: WEATHER_TEST_URL=http://127.0.0.1:8870/ CHROMIUM_PATH=/tmp/chromium python3 tests/history_browser.py
All third-party requests are intercepted; no real coordinates or network.
"""
import json
import os
from datetime import date,timedelta
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright,expect

base=os.environ.get('WEATHER_TEST_URL','http://127.0.0.1:8870/')
executable=os.environ.get('CHROMIUM_PATH')
calls=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=executable,args=['--no-sandbox','--disable-dev-shm-usage'])
    page=browser.new_page(viewport={'width':390,'height':844},service_workers='block')
    page.set_default_timeout(10000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    def route(request):
        url=urlparse(request.request.url)
        params=parse_qs(url.query)
        if url.hostname=='geocoding-api.open-meteo.com':
            calls.append(('geocode',params))
            return request.fulfill(json={'results':[{'name':'Тестовый город','country':'Тест','latitude':10,'longitude':20}]},headers={'Access-Control-Allow-Origin':'*'})
        if url.hostname=='archive-api.open-meteo.com':
            calls.append(('archive',params))
            assert params['models']==['era5']
            start=date.fromisoformat(params['start_date'][0]);end=date.fromisoformat(params['end_date'][0])
            days=[(start+timedelta(days=i)).isoformat() for i in range((end-start).days+1)]
            values={name:[value]*len(days) for name,value in [('temperature_2m_min',-5),('temperature_2m_max',10),('precipitation_sum',0),('wind_speed_10m_max',20),('wind_gusts_10m_max',30)]}
            return request.fulfill(json={'daily':{'time':days,**values}},headers={'Access-Control-Allow-Origin':'*'})
        return request.abort()
    page.route('https://**/*',route)
    page.goto(base,wait_until='domcontentloaded')
    panel=page.locator('#intel-history')
    expect(panel.get_by_role('heading',name='Погода в прошлом')).to_be_visible()
    assert not calls
    panel.locator('input[type=search]').fill('Тестовый город')
    assert not calls
    panel.get_by_role('button',name='Найти город').click()
    panel.get_by_role('button',name='Тестовый город, Тест').click()
    assert len(calls)==1 and calls[0][0]=='geocode'
    panel.locator('input[type=date]').fill('2024-03-01')
    panel.get_by_role('button',name='Загрузить архив').click()
    expect(panel.get_by_role('heading',name='Экстремумы доступного периода')).to_be_visible()
    expect(panel.locator('.history-current-row')).to_contain_text('10 °C')
    expect(panel.locator('.history-table tbody tr')).to_have_count(4)
    assert len([item for item in calls if item[0]=='archive'])==4
    page.locator('#imperialBtn').click()
    expect(panel.locator('.history-current-row')).to_contain_text('50 °F')
    assert len([item for item in calls if item[0]=='archive'])==4
    panel.locator('input[type=date]').fill('2024-02-29')
    expect(panel.locator('.history-output')).to_be_empty()
    panel.get_by_role('button',name='Загрузить архив').click()
    expect(panel.locator('.history-table tbody tr')).to_have_count(4)
    expect(panel.locator('.history-table')).to_contain_text('Нет 29 февраля')
    # Previous three years are all non-leap; only range query is sent.
    assert len([item for item in calls if item[0]=='archive'])==5
    assert not errors,errors
    print('Time Machine browser PASS: explicit geocode/archive only, 4-request comparison, imperial rerender without network, leap-year skips, stale output cleared, 390px.')
    browser.close()
