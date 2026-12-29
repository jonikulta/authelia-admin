import { chromium, firefox, webkit } from 'playwright'
import { parse } from 'yaml'
import bcrypt from 'bcryptjs'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const dir = fs.mkdtempSync(path.join(tmpdir(), 'admin-ui-'))
function file(name, text) {
  const f = path.join(dir, name)
  fs.writeFileSync(f, text)
  return f
}
const password = randomBytes(32).toString('hex')
const engine = process.env.TEST_BROWSER || 'chromium'
const engines = { chromium, firefox, webkit }
assert.ok(Object.hasOwn(engines, engine))
const port = 28463 + Object.keys(engines).indexOf(engine)
const origin = 'http://127.0.0.1:' + port
file(
  'configuration.yml',
  `theme: dark
authentication_backend:
  ldap:
    user: uid=directory-admin,ou=service-accounts,ou=operations,dc=example,dc=org
    address: ldap://directory.example.org:389
webauthn:
  disable: true
  enable_passkey_login: false
session:
  secret: hidden-credential
  cookies:
    - domain: example.org
      authelia_url: https://auth.example.org
access_control:
  default_policy: deny
  rules:
    - domain: wiki.example.org
      policy: one_factor
    - domain: cloud.example.org
      policy: two_factor
identity_providers:
  oidc:
    scopes:
      tenant:
        claims: [tenant]
    clients:
      - client_id: wiki
        client_name: Wiki
        public: true
        redirect_uris: [https://wiki.example.org/callback]
      - client_id: ${'service-'.repeat(12)}api
        client_name: ${'Application'.repeat(10)}
        public: false
        scopes: [openid, tenant, legacy_app]
        redirect_uris: [https://example.org/${'callback'.repeat(20)}]
`,
)
file('other.yaml', 'storage:\r\n  encryption_key: hidden-credential\r\nodd.key: true\r\n')
const child = fork('server/main.js', [], {
  env: {
    PATH: process.env.PATH,
    PORT: String(port),
    ORIGIN: origin,
    CONFIG_DIR: dir,
    CONFIG_FILES: 'configuration.yml,other.yaml',
    STATE_DIR: path.join(dir, 'state'),
    PASSWORD_FILE: file('password', password),
    KEY_FILE: file('key', randomBytes(32).toString('hex')),
    LOG_FILE: file(
      'tail',
      Array.from({ length: 200 }, (_, i) =>
        JSON.stringify({
          time: new Date(Date.now() - i * 245000).toISOString(),
          level: i % 7 ? 'info' : 'warn',
          msg: i % 7 ? 'Access granted' : 'Access denied',
          ...(i === 199
            ? { oidc_client_id: 'portal', domain: 'cloud.example.org', stack: 'x'.repeat(2200) + '\nstack-end' }
            : i === 198
              ? {
                  msg: "The registered client with id 'whatsupdocker-proto' is configured to only support 'client_secret_basic'.",
                }
              : { client_id: 'wiki' }),
        }),
      ).join('\n'),
    ),
  },
})
let browser
try {
  browser = await engines[engine].launch({ executablePath: process.env.TEST_BROWSER_PATH })
  console.log(engine, browser.version())
  const errors = []
  for (const [width, height] of [
    [1440, 900],
    [390, 740],
    [360, 680],
    [430, 840],
    [768, 360],
    [320, 568],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width <= 1000,
      ...(engine !== 'firefox' && width < 1000 ? { isMobile: true } : {}),
    })
    // Avoid contacting real applications. Offer an opaque icon first, then a transparent one.
    const iconData = (shape) =>
      'data:image/svg+xml;base64,' +
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">' + shape + '</svg>',
      ).toString('base64')
    await page.route('**/api/client-icons', (route) =>
      route.fulfill({
        json: {
          icons:
            route.request().postDataJSON().index === 0
              ? [
                  iconData('<rect width="32" height="32" fill="white"/>'),
                  iconData('<circle cx="16" cy="16" r="13" fill="#43d5a5"/>'),
                ]
              : [],
        },
      }),
    )
    async function checkHelp() {
      const fields = page.locator('.ed-fields [name], .ed-fields fieldset')
      assert.ok(await fields.count())
      const missing = await fields.evaluateAll((nodes) =>
        nodes
          .filter((el) => {
            const description = document.getElementById(el.getAttribute('aria-describedby'))
            return (
              !description?.getClientRects().length ||
              description.textContent.length < 15 ||
              (el.tagName !== 'FIELDSET' && !el.labels.length)
            )
          })
          .map((el) => el.name || el.tagName),
      )
      assert.deepEqual(missing, [])
    }
    async function checkControls(context) {
      const clipped = await page.evaluate(() => {
        const root = document.querySelector('dialog[open]') || document
        return [...root.querySelectorAll('button, input, select, textarea, summary, nav a')]
          .filter((el) => {
            const box = el.getBoundingClientRect()
            if (!box.width || !box.height || el.closest('.cm-editor')) return false
            if (box.left < -1 || box.right > innerWidth + 1) return true
            for (let parent = el.parentElement; parent; parent = parent.parentElement) {
              if (!['clip', 'hidden'].includes(getComputedStyle(parent).overflowX)) continue
              const bounds = parent.getBoundingClientRect()
              if (box.left < bounds.left - 1 || box.right > bounds.right + 1) return true
            }
            return false
          })
          .map((el) => el.outerHTML.split('>')[0].slice(0, 90))
      })
      if (clipped.length) errors.push({ width, context, clipped })
    }
    page.on('pageerror', (err) => {
      errors.push(err.message)
      console.error(err.message)
    })
    page.setDefaultTimeout(4500)
    page.on('dialog', async (dialog) => {
      if (dialog.type() === 'confirm') await dialog.accept()
      else await dialog.dismiss()
    })
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        await page.goto(origin)
        break
      } catch (e) {
        if (attempt === 29) throw e
        await delay(100)
      }
    }
    await page.fill('input[type=password]', password)
    await page.click('#login button')
    await page.waitForSelector('aside', { state: 'attached' })
    for (const name of await page.locator('aside nav a').evaluateAll((nodes) => nodes.map((a) => a.hash))) {
      await page.evaluate((hash) => (location.hash = hash), name)
      await page.locator('aside nav a[aria-current][href="' + name + '"]').waitFor({ state: 'attached' })
      if (name === '#overview') {
        if (width === 1440) {
          await page.locator('.recent .event').first().waitFor()
          await page.selectOption('#favorite-client-select', '0')
          await page.click('[data-id="favorite-client-select"]')
          await page.locator('.favorite-app').waitFor()
          await page.keyboard.press('Control+k')
          await page.fill('#palette-query', 'wiki')
          await page.keyboard.press('Enter')
          await page.waitForSelector('dialog #ed-client-client_id')
          await page.click('dialog [data-do=close]')
          await page.evaluate(() => (location.hash = '#overview'))
          await page.locator('.favorite-app').waitFor()
        }
        const panel = page.locator('.panel-version')
        assert.match(await panel.innerText(), /v\d+\.\d+\.\d+/)
        assert.equal(
          await panel.locator('a').getAttribute('href'),
          'https://github.com/jonikulta/authelia-admin',
        )
        await page.route('**/api/check-updates', (route) =>
          route.fulfill({ json: { latest: '0.12.3', available: true } }),
        )
        await panel.getByRole('button', { name: 'Check for updates' }).click()
        await panel.getByText('Update available: v0.12.3').waitFor()
      }
      if (name === '#clients') {
        const canvas = page.locator('.ed-mark canvas')
        await canvas.first().waitFor()
        assert.equal(await canvas.count(), 1)
        assert.equal(await canvas.evaluate((el) => el.getContext('2d').getImageData(0, 0, 1, 1).data[3]), 0)
        assert.ok(await page.locator('.ed-mark').last().textContent())
      }
      if (name === '#logs') {
        await page.waitForSelector('.log-row')
        if (width === 1440) {
          const first = page.locator('.log-row').first()
          await first.locator('summary').click()
          await first.locator('[data-do="rule-event"]').click()
          await page.waitForSelector('#ed-rule-domain')
          assert.equal(await page.inputValue('#ed-rule-domain'), 'cloud.example.org')
          await page.click('dialog [data-editor=cancel]')
          await page.goBack()
          await page.waitForSelector('.log-row')
        }
      }
      await page.evaluate(async () => {
        await document.fonts.ready
      })
      const [w, title] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.querySelector('h1')?.textContent,
      ])
      console.log(width, name, w, title)
      await checkControls(name)
      if (w > width) errors.push(name + ' overflow ' + w)
      if (process.env.SHOTS && width !== 320)
        await page.screenshot({ path: '/tmp/panel-' + engine + width + name.slice(1) + '.png' })
    }
    await page.evaluate(() => (location.hash = '#overview'))
    await delay(200)
    if (width <= 1000) {
      await page.click('#menu')
      await page.keyboard.press('Escape')
      assert.equal(await page.evaluate(() => document.activeElement.id), 'menu')
      await page.tap('#menu')
      await page.tap('dialog a[href="#logs"]')
      await page.waitForSelector('.log-row')
      assert.equal(await page.locator('dialog[open]').count(), 0)
      const row = page.locator('.log-row').first()
      assert.match(await row.innerText(), /OIDC client ID portal/)
      assert.equal(
        await page.locator('.log-row .client-label code').nth(1).innerText(),
        'whatsupdocker-proto',
      )
      await row.locator('summary').tap()
      assert.match(await row.innerText(), /stack-end/)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.fill('#search', 'stack-end')
      assert.equal(await page.locator('.log-row').count(), 1)
      await page.fill('#search', 'missing-fixture-value')
      assert.equal(await page.locator('.log-row').count(), 0)
      await page.fill('#search', '')
      await page.tap('[data-level=warn]')
      assert.equal(await page.inputValue('#level'), 'warn')
      assert.match(await page.locator('[data-level=info]').innerText(), /171/)
      await page.tap('[data-level=warn]')
      await page.tap('[data-do="older"]')
      await page.waitForSelector('[data-do="newer"]:enabled')
      await page.goBack()
      await page.waitForSelector('[data-do="validate"]')
    }
    await page.locator('[data-do="validate"]').first().click()
    await page.locator('dialog details').first().waitFor()
    await page.locator('dialog [data-do="close"]').click()
    if (width === 390) {
      const navigate = async (hash) => {
        await page.evaluate((h) => (location.hash = h), hash)
        await page.locator('aside nav a[aria-current][href="#' + hash + '"]').waitFor({ state: 'attached' })
      }
      // A locator tap alone auto-scrolls off-screen targets and can hide a broken drawer.
      await page.setViewportSize({ width: 360, height: 480 })
      await page.tap('#menu')
      const drawer = page.locator('dialog .dialog-body')
      const last = page.locator('dialog a[href="#audit"]')
      assert.ok((await last.boundingBox()).y >= 480)
      async function swipeUp() {
        if (engine !== 'chromium') {
          // CDP input injection is Chromium-only. Exercise the same scrolling region in other engines.
          await drawer.evaluate((el) => el.scrollBy(0, 350))
          return
        }
        const session = await page.context().newCDPSession(page)
        for (let y = 410; y >= 110; y -= 30) {
          await session.send('Input.dispatchTouchEvent', {
            type: y === 410 ? 'touchStart' : 'touchMove',
            touchPoints: [{ x: 150, y }],
          })
          await delay(18)
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await session.detach()
        await delay(350)
      }
      await swipeUp()
      assert.ok(await drawer.evaluate((el) => el.scrollTop > 0))
      const box = await last.boundingBox()
      assert.ok(box.y > 60 && box.y + box.height <= 480)
      await page.touchscreen.tap(box.x + 45, box.y + box.height / 2)
      await page.waitForSelector('.audit')
      await page.setViewportSize({ width: 390, height: 700 })
      await page.tap('#menu')
      assert.ok(await drawer.evaluate((el) => el.scrollTop === 0))
      assert.ok(await last.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
      await page.tap('dialog [data-do="close"]')
      await navigate('settings')
      await checkHelp()
      const bind = page.locator('[name="ldap.user"]')
      const dn = await bind.inputValue()
      assert.ok(dn.length > 60)
      assert.ok(await bind.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
      await page.tap('[data-editor=yaml]')
      await page.waitForSelector('.ed-code .cm-content')
      await page.tap('[data-editor=form]')
      assert.equal(await bind.inputValue(), dn)
      const lastField = page.locator('[name="ldap.groups_filter"]')
      const stage = page.locator('.ed-settings button[type="submit"]')
      for (const height of [740, 670, 420, 740]) {
        await page.setViewportSize({ width, height })
        await page.waitForFunction((h) => window.innerHeight === h, height)
        await lastField.evaluate((el) => el.scrollIntoView({ block: 'end' }))
        const fieldBox = await lastField.boundingBox()
        const actionBox = await stage.boundingBox()
        assert.ok(actionBox.y >= fieldBox.y + fieldBox.height, 'Stage changes overlaps the last field')
        // Use a scroll gesture after focusing the field. Firefox can coalesce two
        // programmatic scroll requests when the viewport has just resized.
        if (engine === 'firefox') {
          await page.mouse.move(10, height / 2)
          await page.mouse.wheel(0, height)
        } else {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        }
        await page.waitForFunction(
          () => window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1,
        )
        const bounds = await stage.evaluate((el) => ({
          bottom: el.getBoundingClientRect().bottom,
          scrollY,
          innerHeight,
          height: document.documentElement.scrollHeight,
        }))
        assert.ok(bounds.bottom <= bounds.innerHeight && bounds.bottom >= 44, JSON.stringify(bounds))
      }
      const sections = page.locator('.ed-sections button')
      for (let index = 1; index < (await sections.count()); index++) {
        const expected = await sections.nth(index).innerText()
        await sections.nth(index).tap()
        assert.equal(await page.locator('.ed-form-shell h3').innerText(), expected.trim())
        await checkHelp()
        assert.ok((await page.locator('.ed-intro').innerText()).length > 40)
        if (process.env.SHOTS && expected.includes('lockout'))
          await page.screenshot({ path: '/tmp/admin-lockout-' + engine + '.png' })
        await checkControls(expected)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      }
      await page.tap('[data-editor="section:webauthn"]')
      const webauthn = page.getByRole('group', { name: 'Enable WebAuthn' })
      const yes = webauthn.getByRole('radio', { name: 'Yes' })
      const no = webauthn.getByRole('radio', { name: 'No' })
      assert.ok(await no.isChecked())
      await no.press('ArrowLeft')
      assert.ok(await yes.isChecked())
      assert.deepEqual((await webauthn.ariaSnapshot()).match(/radio "[^"]+"( \[checked\])?/g), [
        'radio "Yes" [checked]',
        'radio "No"',
        'radio "Inherit"',
      ])
      assert.ok(
        await yes.evaluate(
          (el) =>
            el === document.activeElement && getComputedStyle(el.closest('label')).outlineStyle === 'solid',
        ),
      )
      await page.tap('[data-editor=yaml]')
      await page.tap('[data-editor=form]')
      assert.ok(await yes.isChecked())
      const login = page.getByRole('group', { name: 'Passkey login' })
      await login.getByRole('radio', { name: 'Inherit' }).check()
      const edit = page.waitForRequest('**/api/edit')
      await stage.tap()
      const [change] = (await edit).postDataJSON().changes
      assert.deepEqual(change.path, ['webauthn'])
      assert.deepEqual(parse(change.yaml), { disable: false })
      await page.getByText('Pending changes', { exact: false }).waitFor()
      await navigate('clients')
      await page.fill('#ed-search', 'missing-client')
      await page.waitForSelector('#ed-no-clients')
      await page.fill('#ed-search', '')
      await page.selectOption('#ed-filter', 'Confidential')
      assert.equal(await page.locator('button.ed-client:visible').count(), 1)
      await page.selectOption('#ed-filter', '')
      for (const selector of ['client:0', 'metadata', 'add-client', 'client:1']) {
        await page.tap('[data-editor="' + selector + '"]')
        await page.waitForSelector('dialog[open]')
        await page.setViewportSize({ width: 360, height: 480 })
        if (selector !== 'metadata') await checkHelp()
        else assert.equal(await page.locator('.ed-copy .ed-help').count(), 6)
        await checkControls(selector)
        const backgroundY = await page.evaluate(() => scrollY)
        assert.ok(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth))
        await swipeUp()
        assert.ok(await drawer.evaluate((el) => el.scrollTop > 0))
        assert.equal(await page.evaluate(() => scrollY), backgroundY)
        assert.equal((await page.locator('dialog header').first().boundingBox()).y, 0)
        if (selector === 'add-client') {
          await page.tap('.ed-secret summary')
          await page.tap('[data-editor=generate]')
          await page.waitForSelector('.ed-generated textarea')
          assert.ok(await page.isDisabled('dialog [type=submit]'))
          await checkControls('generated password')
          if (engine === 'chromium') {
            await page.tap('[data-editor=copy-password]')
            await page.waitForFunction(
              async () =>
                (await navigator.clipboard.readText()) ===
                document.querySelector('.ed-generated textarea').value,
            )
          }
        }
        if (selector === 'metadata') {
          assert.equal(await page.locator('.ed-copy code').count(), 6)
          assert.ok(
            await page
              .locator('.ed-copy code')
              .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth)),
          )
          if (engine === 'chromium') {
            await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
            await page.tap('[aria-label="Copy JWKS"]')
            assert.equal(
              await page.evaluate(() => navigator.clipboard.readText()),
              'https://auth.example.org/jwks.json',
            )
          }
        } else {
          await drawer.evaluate((el) => (el.scrollTop = el.scrollHeight))
          assert.ok(
            await page
              .locator('dialog .ed-footer')
              .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
          )
        }
        await page.setViewportSize({ width, height: 700 })
        assert.equal((await page.locator('dialog header').first().boundingBox()).y, 0)
        await page.tap('dialog [data-do="close"]')
      }
      await page.tap('[data-editor="client:0"]')
      const scope = (name) => page.locator('.ed-scopes input[value="' + name + '"]')
      assert.equal(await page.locator('.ed-scopes input:checked').count(), 4)
      assert.ok(await scope('authelia.bearer.authz').isDisabled())
      await scope('groups').uncheck()
      await scope('tenant').check()
      await page.tap('dialog [data-editor=yaml]')
      await page.waitForSelector('.ed-code .cm-content')
      await page.tap('dialog [data-editor=form]')
      assert.equal(await scope('groups').isChecked(), false)
      assert.equal(await scope('tenant').isChecked(), true)
      await page.tap('.ed-secret summary')
      await page.fill('.ed-secret input', 'temporary-fixture')
      await page.tap('dialog [data-editor=yaml]')
      await page.waitForSelector('dialog [role=alert]')
      assert.equal(await page.inputValue('.ed-secret input'), 'temporary-fixture')
      await page.tap('dialog [data-do=close]')
      await page.tap('[data-editor="client:1"]')
      assert.equal(await page.inputValue('.ed-generated textarea'), '')
      await page.tap('.ed-secret summary')
      await page.tap('[data-editor=generate]')
      await page.waitForSelector('.ed-generated textarea')
      const secret = await page.inputValue('.ed-generated textarea')
      assert.ok(/^[a-f0-9]{64}$/.test(secret))
      const digest = await page.inputValue('dialog [name=client_secret]')
      assert.ok(await bcrypt.compare(secret, digest))
      await page.tap('[data-editor=saved-password]')
      assert.equal(await page.inputValue('.ed-generated textarea'), '')
      const staged = page.waitForRequest('**/api/edit')
      assert.ok(await scope('legacy_app').isChecked())
      await page.fill('dialog [name=grant_types]', 'authorization_code')
      await page.fill('dialog [name=redirect_uris]', '')
      await scope('email').check()
      await page.getByRole('group', { name: 'Require PKCE' }).getByRole('radio', { name: 'Yes' }).check()
      await page.tap('dialog [type=submit]')
      await page.waitForSelector('dialog', { state: 'hidden' })
      const payload = (await staged).postData()
      const client = parse(JSON.parse(payload).changes[0].yaml)
      assert.equal(client.require_pkce, true)
      assert.equal(client.public, false)
      assert.ok(payload.includes(digest) && !payload.includes(secret))
      await page.tap('[data-editor="client:1"]')
      for (const name of ['openid', 'tenant', 'legacy_app', 'email']) assert.ok(await scope(name).isChecked())
      await page.fill('dialog [name=grant_types]', 'client_credentials')
      assert.ok(await scope('offline_access').isDisabled())
      await page.tap('dialog [type=submit]')
      await page.waitForSelector('dialog [role=alert]')
      await page.tap('dialog [data-do=close]')
      await navigate('overview')
      await page.tap('[data-do=validate]')
      await page
        .locator('.finding.block')
        .filter({ hasText: 'needs a redirect URI' })
        .getByRole('button')
        .tap()
      await page.waitForSelector('#ed-client-redirect_uris:focus')
      assert.match(await page.inputValue('#ed-client-client_id'), /^service-/)
      await page.fill('#ed-client-redirect_uris', 'https://service.example.org/callback')
      await page.tap('dialog [type=submit]')
      await page.waitForSelector('dialog', { state: 'hidden' })
      await page.getByText('Rerun preflight').tap()
      await page.waitForSelector('dialog details')
      assert.doesNotMatch(await page.locator('dialog').innerText(), /needs a redirect URI/)
      await page.locator('.finding').filter({ hasText: 'LDAP without TLS' }).getByRole('button').tap()
      await page.waitForSelector('[name="ldap.start_tls"]:focus')
      await page.tap('[data-do=validate]')
      const unknown = page.locator('.finding').filter({ hasText: 'Unknown section' })
      await unknown.getByRole('button', { name: 'Go to field' }).tap()
      await page.waitForSelector('#ed-source .cm-content:focus')
      assert.equal(await page.locator('.ed-tabs [aria-pressed=true]').innerText(), 'other.yaml')
      await page.waitForFunction(() => window.getSelection().toString() === 'odd.key')
      await navigate('rules')
      await page.tap('[data-editor="simulate"]')
      await checkHelp()
      await page.waitForSelector('dialog[open]')
      assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
      await page.fill('#ed-simulator-domain', 'wiki.example.org')
      await page.fill('#ed-simulator-name', 'Wiki visit')
      await page.selectOption('#ed-simulator-expected', 'one_factor')
      await page.tap('#ed-sim button[value=save]')
      await page.waitForSelector('#ed-saved')
      await page.tap('dialog [data-do="close"]')
      await page.tap('[data-editor="rule:0"]')
      await checkHelp()
      await page.tap('dialog [data-editor=yaml]')
      await page.waitForSelector('.ed-code .cm-content')
      await page.tap('dialog [data-editor=form]')
      await page.tap('dialog [data-editor=cancel]')
      const second = await page.locator('.ed-domain[data-editor="rule:1"]').innerText()
      await page.locator('[data-editor="down:0"]').tap()
      await page.locator('.ed-domain[data-editor="rule:0"]').filter({ hasText: second }).waitFor()
      await page.tap('.top [data-do="review"]')
      await page.waitForSelector('.ed-results')
      assert.equal(await page.locator('.finding:not(.warning) [data-ignore]').count(), 0)
      await unknown.getByRole('button', { name: 'Ignore' }).tap()
      assert.equal(await unknown.isVisible(), false)
      assert.ok(await page.getByText('Redis not detected', { exact: false }).isVisible())
      await page.reload()
      await page.tap('.top [data-do="review"]')
      const ignored = page.getByText('Ignored warnings (1)', { exact: true })
      await ignored.waitFor()
      assert.equal(await unknown.isVisible(), false)
      await ignored.tap()
      await unknown.getByRole('button', { name: 'Unignore' }).tap()
      assert.ok(await unknown.isVisible())
      assert.equal(await ignored.count(), 0)
      const simulation = await page.locator('.ed-results').innerText()
      assert.match(simulation, /Wiki visit/)
      assert.match(simulation, /On disk · one_factor Rule 1/)
      assert.match(simulation, /Proposed · one_factor Rule 2/)
      const patch = await page.locator('dialog pre.diff').first().textContent()
      assert.match(
        patch,
        /^--- a\/configuration\.yml.*\n\+\+\+ b\/configuration\.yml.*\n@@ -\d+,\d+ \+\d+,\d+ @@/,
      )
      assert.match(patch, /^- .*domain:/m)
      assert.match(patch, /^\+ .*domain:/m)
      assert.doesNotMatch(patch, /hidden-credential/)
      await page.tap('dialog [data-do="undo-preview"]')
      await page.getByText('After undo', { exact: true }).waitFor()
      assert.doesNotMatch(await page.locator('dialog').innerText(), /hidden-credential/)
      await page.tap('dialog [data-do="undo"]')
      await page.locator('.ed-domain[data-editor="rule:1"]').filter({ hasText: second }).waitFor()
      await page.getByText('Pending changes', { exact: false }).waitFor()
      await navigate('studio')
      assert.doesNotMatch(await page.locator('#ed-source').innerText(), /hidden-credential/)
      await page.locator('[data-editor="discard"]').tap()
      await page.locator('[data-editor="confirm-discard"]').tap()
      await page.waitForSelector('dialog', { state: 'hidden' })
      await navigate('backups')
      await page.locator('[data-do="backup"]').tap()
      await page.locator('[data-do="verify"]').tap()
      await page.waitForSelector('dialog[open] pre')
      await page.locator('dialog [data-do="close"]').tap()
      await page.locator('[data-do="restore"]').tap()
      await page.waitForSelector('dialog details')
      assert.equal(await page.locator('[data-finding]').count(), 0)
      assert.equal(await page.locator('#apply').count(), 0)
      // Simulate a persisted failed restart and a later successful probe in this browser.
      const snapshot = await page.locator('#view [data-do="restore"]').getAttribute('data-id')
      let recovered = false
      await page.route('**/api/state', async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        if (!recovered)
          json.recovery = {
            id: 'timeout',
            time: Date.now(),
            cooldownMs: 30000,
            message: 'Readiness endpoint returned HTTP 503.',
            after: json.base,
            filesWritten: true,
            snapshot,
          }
        await route.fulfill({ response, json })
      })
      await page.route('**/api/recheck', async (route) => {
        assert.equal(route.request().postDataJSON().id, 'timeout')
        recovered = true
        await route.fulfill({ json: { ready: true, message: 'Authelia is ready.' } })
      })
      await page.reload()
      await page.tap('[data-do="recovery"]')
      await page.waitForSelector('#recovery-logs .message')
      assert.match(await page.locator('#cooldown').innerText(), /remaining/)
      assert.equal(await page.locator('dialog [data-do="restore"]').getAttribute('data-id'), snapshot)
      await page.tap('dialog [data-do="restore"]')
      await page.waitForSelector('dialog details')
      assert.equal(await page.locator('#apply').count(), 0)
      await page.tap('dialog [data-do="close"]')
      await page.tap('[data-do="recovery"]')
      await page.tap('dialog [data-do="recheck"]')
      await page.getByText('Authelia is ready.').waitFor()
      assert.equal(await page.locator('[data-do="recovery"]').count(), 0)
    }
    if (width === 320) {
      await page.evaluate(() => (location.hash = '#logs'))
      await page.waitForSelector('.log-row')
      await page.fill('#search', 'stack-end')
      await page.tap('[data-do=clear-logs]')
      await page.tap('dialog .actions [data-do=close]')
      assert.equal(await page.locator('.log-row').count(), 1)
      await page.tap('[data-do=clear-logs]')
      await page.tap('[data-do=confirm-clear]')
      await page.waitForSelector('#stream .empty')
      assert.equal(await page.inputValue('#search'), '')
      await page.reload()
      await page.getByText('No events in the log tail').waitFor()
      fs.appendFileSync(path.join(dir, 'tail'), '\nlevel=info msg="After clear"\n')
      await page.tap('[data-do=refresh]')
      await page.waitForSelector('.log-row')
      assert.equal(await page.locator('.log-row').count(), 1)
      assert.equal(await page.locator('.log-row .message').innerText(), 'After clear')
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  child.kill()
  fs.rmSync(dir, { recursive: true, force: true })
}
