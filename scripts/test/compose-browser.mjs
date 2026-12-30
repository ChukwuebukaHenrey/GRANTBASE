import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { buildWorker } from '../../ops/compose/build.mjs';
import { nlngEnquiry, permissionEmail } from '../../supabase/functions/automation/contacts.ts';

function permissionCase(width, target, to) {
  const { contact, subject, body } = permissionEmail(target);
  return { width, url: contact.buttons[0][0].url, to, subject, body };
}

async function expectDraft(page, { to, subject, body }) {
  await expect(page.locator('#draft')).toBeVisible();
  await expect(page.locator('#state')).toBeHidden();
  for (const [field, expected] of Object.entries({ to, subject, body })) {
    const value = page.locator('#' + field);
    await expect(value).toBeVisible();
    assert.equal(await value.textContent(), expected);
  }

  const open = page.locator('#open');
  await expect(open).toBeVisible();
  const mailto = new URL(await open.getAttribute('href'));
  assert.equal(mailto.protocol, 'mailto:');
  assert.equal(decodeURIComponent(mailto.pathname), to);
  assert.deepEqual([...mailto.searchParams.keys()].sort(), ['body', 'subject']);
  assert.equal(mailto.searchParams.get('subject'), subject);
  assert.equal(mailto.searchParams.get('body'), body.replaceAll('\n', '\r\n'));
}

export async function testCompose(browser) {
  const source = await buildWorker();
  const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const cases = [
    permissionCase(320, 'https://www.kent.ac.uk/scholarships/one', 'WebEditors@kent.ac.uk'),
    permissionCase(360, 'https://www.lboro.ac.uk/scholarships/one', 'copyright@lboro.ac.uk'),
    {
      width: 1280,
      url: nlngEnquiry().buttons[0][0].url,
      to: 'Contact@nlng.com',
      subject: 'Official NLNG Undergraduate Scholarship Scheme announcement',
      body: 'Hello,\n\nCould you share the official link to the current NLNG Undergraduate Scholarship Scheme (UGSS) announcement, including eligibility, the deadline and how to apply? If applications are closed, please let us know.\n\nThank you,\nGrantBase',
    },
  ];

  for (const draft of cases) {
    const url = new URL(draft.url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.pathname + url.search, '/');
    assert.ok(url.hash);

    const mobile = draft.width < 400;
    const context = await browser.newContext({
      offline: true,
      viewport: { width: draft.width, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    try {
      const unexpected = [];
      await context.route('**/*', async route => {
        const request = route.request();
        const resource = new URL(request.url());
        if (resource.origin !== url.origin || request.method() !== 'GET' ||
            resource.search || !['/', '/compose.js'].includes(resource.pathname)) {
          unexpected.push(request.url());
          await route.abort();
          return;
        }
        const response = await worker.fetch(new Request(resource));
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      });
      await context.addInitScript(() => {
        window.copiedText = [];
        window.mailtoClicks = 0;
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async text => {
            if (window.denyClipboard) throw new Error('Clipboard unavailable');
            window.copiedText.push(text);
          } },
        });
        document.addEventListener('click', event => {
          if (event.target.closest('a[href^="mailto:"]')) {
            window.mailtoClicks++;
            event.preventDefault();
          }
        }, true);
      });

      const page = await context.newPage();
      const navigation = await context.newCDPSession(page);
      await navigation.send('Page.enable');
      navigation.on('Page.frameRequestedNavigation', ({ url: destination }) => {
        if (destination.startsWith('mailto:')) unexpected.push(destination);
      });
      page.on('popup', () => unexpected.push('popup'));

      await page.goto(draft.url);
      await expectDraft(page, draft);
      const layout = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      assert.equal(layout.viewport, draft.width);
      assert.ok(layout.content <= layout.viewport, 'The draft must fit the viewport without horizontal scrolling');
      assert.deepEqual(await page.evaluate(() => window.copiedText), []);
      for (const field of ['to', 'subject', 'body']) await page.locator(`[data-copy="${field}"]`).click();
      assert.deepEqual(await page.evaluate(() => window.copiedText), [draft.to, draft.subject, draft.body]);
      assert.equal(await page.evaluate(() => window.mailtoClicks), 0);
      assert.equal(page.url(), draft.url);

      await page.locator('#open').click();
      assert.equal(await page.evaluate(() => window.mailtoClicks), 1);
      await expectDraft(page, draft);
      await page.evaluate(() => { window.denyClipboard = true; });
      await page.locator('[data-copy="body"]').click();
      await expect(page.locator('#feedback')).toContainText('Press and hold');
      assert.equal(await page.evaluate(() => window.getSelection().toString()), draft.body);

      await page.reload();
      await expectDraft(page, draft);
      assert.equal(await page.evaluate(() => window.mailtoClicks), 0);
      assert.equal(page.url(), draft.url);

      const invalid = new URL('/#invalid-draft', url);
      await page.goto(invalid.href);
      await expect(page.locator('#draft')).toBeHidden();
      await expect(page.locator('#state')).toBeVisible();
      await expect(page.locator('#state')).not.toContainText(/loading/i);
      assert.equal(await page.evaluate(() => window.mailtoClicks), 0);
      assert.deepEqual(unexpected, [], 'The review page must not open an email client, popup, or external resource');
    } finally {
      await context.close();
    }
  }
  console.log('PASS: Telegram drafts, native email link, reload and clipboard recovery at 320px, 360px and 1280px');
}
