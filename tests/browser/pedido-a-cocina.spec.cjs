const { test, expect } = require('@playwright/test');

test('Caja ve un solo pedido nuevo y lo envía a cocina', async ({ page }) => {
  const user = {
    id: '00000000-0000-4000-8000-000000000001',
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: new Date().toISOString(),
  };
  const order = {
    id: 9123,
    estado: 'nuevo',
    tipo: 'delivery',
    canal: 'whatsapp',
    cliente_nombre: 'Cliente de prueba',
    metodo_pago: 'Efectivo',
    pagado: false,
    total: 90,
    created_at: new Date().toISOString(),
    order_items: [{ id: 1, nombre: 'Pizza de prueba', cantidad: 1, precio: 90 }],
  };

  // Simulamos la sesión y los servicios externos. La interfaz de Next.js es real.
  await page.addInitScript(session => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
  }, {
    user,
    access_token: 'token-ficticio',
    refresh_token: 'refresh-ficticio',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  });

  await page.routeWebSocket('ws://127.0.0.1:54321/**', () => {});
  await page.route('http://127.0.0.1:54321/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/rest/v1/profiles') {
      await route.fulfill({ json: { id: user.id, nombre: 'Caja de prueba', rol: 'cajero' } });
    } else {
      await route.fulfill({ json: path === '/rest/v1/orders' ? [order] : [] });
    }
  });

  const actions = [];
  await page.route('**/api/pedidos/accion', async route => {
    const action = route.request().postDataJSON();
    actions.push(action);
    if (action.accion !== 'cocina' || action.orderId !== order.id) {
      await route.fulfill({ status: 400, json: { error: 'Acción inesperada' } });
      return;
    }
    order.estado = 'cocina';
    order.cocina_at = new Date().toISOString();
    await route.fulfill({ json: { ok: true } });
  });

  await page.goto('/panel/pedidos');
  const orderNumber = '#' + order.id;
  const newOrders = page.locator('.col').filter({ has: page.getByRole('heading', { name: /^Nuevos/ }) });
  await expect(page.getByText(orderNumber, { exact: true })).toHaveCount(1);
  await expect(newOrders.getByText(orderNumber, { exact: true })).toBeVisible();

  const sent = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/pedidos/accion');
  await newOrders.getByRole('button', { name: 'A cocina' }).click();
  expect((await sent).ok()).toBe(true);
  expect(actions).toEqual([{ accion: 'cocina', orderId: order.id, pagado: false }]);

  await page.reload();
  const cooking = page.locator('.col').filter({ has: page.getByRole('heading', { name: /^En cocina/ }) });
  await expect(cooking.getByText(orderNumber, { exact: true })).toBeVisible();
  await expect(newOrders.getByText(orderNumber, { exact: true })).toHaveCount(0);

  await page.getByRole('link', { name: /^Cocina/ }).click();
  await expect(page.getByText(orderNumber, { exact: true })).toHaveCount(1);
  await expect(page.getByText(/Pizza de prueba/)).toBeVisible();
});
