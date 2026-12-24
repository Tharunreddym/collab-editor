import { expect, test } from '@playwright/test';

const unique = () => Math.random().toString(36).slice(2, 10);

async function signUp(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const name = `e2e_${unique()}`;
  const res = await page.request.post('/api/auth/register', { data: { username: name, email: `${name}@example.com`, password: 'long enough' } });
  const { token } = await res.json();
  await page.addInitScript((t) => localStorage.setItem('token', t), token);
  return { context, page, name, token };
}

async function makeRoom({ page, token }, options = {}) {
  const res = await page.request.post('/api/rooms', {
    headers: { authorization: `Bearer ${token}` },
    data: { name: 'Demo', language: 'javascript', is_public: true, ...options },
  });
  return (await res.json()).room.id;
}

const editor = (page) => page.locator('.cm-content').first();
const text = (page) => editor(page).evaluate((el) => [...el.querySelectorAll('.cm-line')].map((l) => {
  const copy = l.cloneNode(true);
  copy.querySelectorAll('.cm-guest-caret').forEach((c) => c.remove());
  return copy.textContent;
}).join('\n'));
async function open(person, room) {
  await person.page.goto(`/room/${room}`);
  await expect(person.page.getByText('Live')).toBeVisible();
}

test('two people type at once, see each other and end with the same text', async ({ browser }) => {
  const [ann, bob] = [await signUp(browser), await signUp(browser)];
  const room = await makeRoom(ann);
  await Promise.all([open(ann, room), open(bob, room)]);
  await editor(ann.page).click();
  await ann.page.keyboard.type('first line');
  await expect.poll(() => text(bob.page)).toBe('first line');

  await editor(bob.page).click();
  await bob.page.keyboard.press('Control+End');
  await Promise.all([
    ann.page.keyboard.type(' from ann', { delay: 15 }),
    bob.page.keyboard.type(' from bob', { delay: 11 }),
  ]);
  await expect(ann.page.getByTestId('save-state')).toHaveText('All changes saved');
  await expect(bob.page.getByTestId('save-state')).toHaveText('All changes saved');
  await expect.poll(async () => (await text(ann.page)) === (await text(bob.page))).toBe(true);
  expect((await text(ann.page)).length).toBe('first line from ann from bob'.length);
  await expect(ann.page.locator('.cm-guest-name', { hasText: bob.name })).toBeVisible();
});

test('typing without a connection is kept', async ({ browser }) => {
  const [ann, bob] = [await signUp(browser), await signUp(browser)];
  const room = await makeRoom(ann);
  let cut = false;
  const sockets = [];
  await ann.page.routeWebSocket(/\/ws$/, (page) => {
    if (cut) return page.close();
    const server = page.connectToServer();
    return sockets.push(page, server);
  });
  await Promise.all([open(ann, room), open(bob, room)]);
  await editor(ann.page).click();
  await ann.page.keyboard.type('online');
  await expect.poll(() => text(bob.page)).toBe('online');

  cut = true;
  await Promise.all(sockets.map((s) => s.close()));
  await expect(ann.page.getByText('Offline')).toBeVisible();
  await ann.page.keyboard.type(', then offline');
  await expect(ann.page.getByTestId('save-state')).toHaveText('Your typing is kept and goes out when you are back');
  expect(await text(bob.page)).toBe('online');

  cut = false;
  await expect.poll(() => text(bob.page), { timeout: 20_000 }).toBe('online, then offline');
});

test('undo takes back only your own typing', async ({ browser }) => {
  const [ann, bob] = [await signUp(browser), await signUp(browser)];
  const room = await makeRoom(ann);
  await Promise.all([open(ann, room), open(bob, room)]);
  await editor(ann.page).click();
  await ann.page.keyboard.type('ann');
  await expect.poll(() => text(bob.page)).toBe('ann');
  await editor(bob.page).click();
  await bob.page.keyboard.press('Control+End');
  await bob.page.keyboard.type(' bob');
  await expect.poll(() => text(ann.page)).toBe('ann bob');
  await ann.page.keyboard.press('Control+z');
  await expect.poll(() => text(bob.page)).toBe(' bob');
});

test('history plays back and restores an old version', async ({ browser }) => {
  const ann = await signUp(browser);
  const room = await makeRoom(ann);
  await open(ann, room);
  await editor(ann.page).click();
  await ann.page.keyboard.type('good');
  await expect(ann.page.getByTestId('save-state')).toHaveText('All changes saved');
  await ann.page.keyboard.press('Control+a');
  await ann.page.keyboard.type('bad');
  await expect(ann.page.getByTestId('save-state')).toHaveText('All changes saved');
  await ann.page.getByRole('button', { name: 'History' }).click();
  const slider = ann.page.getByRole('slider', { name: 'Version' });
  const shown = ann.page.locator('section[aria-label="Version history"] .cm-content');
  await expect(shown).toHaveText('bad');
  await slider.focus();
  while ((await shown.textContent()) !== 'good') await ann.page.keyboard.press('ArrowLeft');
  await ann.page.getByRole('button', { name: 'Restore this version' }).click();
  await expect.poll(() => text(ann.page)).toBe('good');
});

test('code from others cannot read the page, and endless loops stop', async ({ browser }) => {
  const ann = await signUp(browser);
  const room = await makeRoom(ann);
  await open(ann, room);
  const run = async (code) => {
    await editor(ann.page).fill(code);
    await ann.page.getByRole('button', { name: 'Run', exact: true }).click();
    const panel = ann.page.locator('pre');
    await expect(panel).toBeVisible({ timeout: 8000 });
    const output = await panel.textContent();
    await ann.page.getByRole('button', { name: 'Close' }).click();
    return output;
  };
  expect(await run('console.log(1 + 1, [1, 2])')).toBe('2 [1,2]');
  expect(await run('console.log(typeof localStorage, typeof document, typeof parent)')).toBe('undefined undefined undefined');
  expect(await run('await fetch("/api/rooms")')).toMatch(/TypeError/);
  expect(await run('while (true) {}')).toContain('Stopped after 3 seconds');
});

test('a viewer reads along but cannot type', async ({ browser }) => {
  const [ann, bob] = [await signUp(browser), await signUp(browser)];
  const room = await makeRoom(ann, { is_public: false });
  await ann.page.request.post(`/api/rooms/${room}/invite`, { headers: { authorization: `Bearer ${ann.token}` }, data: { username: bob.name, role: 'viewer' } });
  await Promise.all([open(ann, room), open(bob, room)]);
  await editor(ann.page).click();
  await ann.page.keyboard.type('look');
  await expect.poll(() => text(bob.page)).toBe('look');
  await editor(bob.page).click();
  await bob.page.keyboard.type('nope');
  await expect(bob.page.getByText('You can read, not edit')).toBeVisible();
  expect(await text(ann.page)).toBe('look');
});
