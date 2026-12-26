import { test, expect } from './lib/base.ts';

test('phone menu closes on keyboard exit, Escape and switching to desktop', async ({ page }) => {
  if (page.viewportSize()!.width >= 900) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/account');
  const menu = page.locator('header .nav-mobile');
  const toggle = menu.locator('summary');
  const panel = menu.locator('nav');
  await toggle.press('Enter');
  await expect(panel.locator('a[aria-current="page"]')).toHaveAttribute('href', '/account');
  await panel.locator('a').last().press('Tab');
  await expect(panel.locator('#theme-choice')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel).toBeHidden();
  await toggle.press('Enter');
  await panel.locator('a').first().press('Escape');
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(menu).not.toHaveAttribute('open');
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(panel).toBeHidden();
});

test('phone submission link works from the student and staff shells in either orientation', async ({ page }) => {
  const menu = page.locator('header .nav-mobile');
  const toggle = menu.locator('summary');
  for (const [path, width, height] of [['/', 320, 568], ['/admin', 568, 320]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(path);
    await toggle.click();
    const submit = menu.getByRole('link', { name: 'Submit an opportunity' });
    await expect(submit).toBeInViewport({ ratio: 1 });
    await expect(menu.locator('nav')).toBeInViewport({ ratio: 1 });
    expect(await menu.locator('nav').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await submit.click();
    await expect(page).toHaveURL(/\/submit$/);
    await toggle.click();
    await expect(submit).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await expect(menu.locator('nav')).toBeHidden();
  }
});

test('mobile navigation follows reading direction and yields to forms and Apply', async ({page}) => {
  await page.setViewportSize({width:360,height:640});
  await page.goto('/');
  const dock = page.getByRole('navigation', {name:'Quick links'});
  const header = page.locator('.topbar');
  await expect(dock.locator('[aria-current]')).toHaveText('Home');
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(header).not.toBeInViewport();
  await expect(dock).not.toBeInViewport();
  await page.evaluate(() => window.scrollBy(0, -70));
  await expect(header).toBeInViewport({ratio:1});
  await expect(dock).toBeInViewport({ratio:1});
  await page.locator('.nav-mobile summary').click();
  await expect(dock).toBeHidden();
  await page.keyboard.press('Escape');
  await dock.getByRole('link',{name:'Discover'}).click();
  await expect(dock.locator('[aria-current]')).toHaveText('Discover');
  await page.locator('#q').focus();
  await expect(dock).toBeHidden();
  await page.locator('#filters-open').click();
  await expect(dock).toBeHidden();
  await page.locator('#filters-close').click();
  await expect(dock).toBeInViewport();
  await page.goto('/p/fixture-open-scholarship');
  await expect(page.locator('.detail-head .actions')).toBeInViewport();
  await expect(dock).toBeHidden();
});

test('the phone dock moves its selection across document navigation and respects reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const value = getItem.call(this, key);
      if (key === 'gb.dock-transition' && value) document.documentElement.dataset.dockHandoff = value;
      return value;
    };
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this.matches('.dock-selection') && Array.isArray(keyframes)) {
        document.documentElement.dataset.dockAnimation = String(keyframes[0].transform);
      }
      return animate.call(this, keyframes, options);
    };
  });

  await page.goto('/?fixture=source-query');
  const dock = page.getByRole('navigation', { name: 'Quick links' });
  const discover = dock.getByRole('link', { name: 'Discover' });
  await discover.evaluate(link => link.setAttribute('href', '/discover?fixture=target-query'));
  const bounds = (await discover.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await expect(discover).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.14)');
  const [response] = await Promise.all([page.waitForNavigation(), page.mouse.up()]);
  expect(response?.request().resourceType()).toBe('document');
  await expect(discover).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('html')).toHaveAttribute('data-dock-animation', 'translateX(-100%)');
  await expect(page.locator('html')).toHaveAttribute('data-dock-handoff', /"fromPath":"\/","toPath":"\/discover"/);
  await expect(page.locator('html')).not.toHaveAttribute('data-dock-handoff', /(?:source|target)-query/);

  await dock.getByRole('link', { name: 'Tracker' }).press('Enter');
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.locator('html')).toHaveAttribute('data-dock-animation', 'translateX(-200%)');
  await page.goBack();
  await expect(discover).toHaveAttribute('aria-current', 'page');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await dock.getByRole('link', { name: 'Saved' }).click();
  await expect(page).toHaveURL(/\/saved$/);
  await expect(dock.getByRole('link', { name: 'Saved' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('html')).not.toHaveAttribute('data-dock-animation');
});

test('phone dock stays rounded and the logo shares desktop colours in both themes', async ({ page }) => {
  const dock = page.getByRole('navigation', { name: 'Quick links' });
  const logo = page.getByRole('link', { name: 'Grantbase home' });
  const colours = () => logo.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor, getComputedStyle(el.querySelector('svg')!).color]);

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/discover');
    const desktopColours = await colours();
    await expect(dock).toBeHidden();
    for (const width of [320, 390, 899]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(dock).toBeInViewport({ ratio: 1 });
      expect(await colours()).toEqual(desktopColours);
      expect(await dock.evaluate(el => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius];
        return box.left >= 10 && box.right <= innerWidth - 10 && box.bottom <= innerHeight - 12 && radii.every(radius => parseFloat(radius) >= box.height / 2);
      })).toBe(true);
      expect(await dock.getByRole('link').evaluateAll(links => links.every(link => {
        const box = link.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44;
      }))).toBe(true);
    }
  }
});

test('Discover keeps results clear and brings search back on demand', async ({page}) => {
  await page.goto('/discover');
  const search = page.locator('#q');
  const jump = page.locator((page.viewportSize()!.width < 900 ? '.topbar' : '#filter-panel')+' .search-jump');
  await expect(jump).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 720));
  await expect(page.locator('html')).toHaveAttribute('data-scroll', 'down');
  await expect(search).not.toBeInViewport();
  await expect(jump).not.toBeInViewport();
  await page.evaluate(() => window.scrollBy(0, -75));
  await expect(page.locator('html')).toHaveAttribute('data-scroll', 'up');
  // Let the returning header finish its transform before clicking the shortcut.
  await page.locator('.topbar').evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
  });
  await expect(jump).toBeInViewport({ratio:1});
  await expect(search).not.toBeInViewport();
  await jump.click();
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport({ratio:1});
  await expect(jump).toBeHidden();
});
