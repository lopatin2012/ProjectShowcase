import assert from 'node:assert/strict';
import test from 'node:test';
import { DIRECTION_COLORS } from '../../src/lib/directionsStore.ts';
import { createDirection, startApiServer } from '../helpers/api-server.mjs';

test('server accepts every direction color from the shared client palette', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    for (const [index, color] of DIRECTION_COLORS.entries()) {
      const response = await createDirection(api, admin.cookie, {
        name: `Направление ${index + 1}`,
        colorId: color.id,
      });
      assert.equal(response.status, 201, `color ${color.id} should be accepted`);
      assert.equal(response.data.direction.colorId, color.id);
    }
    assert.ok(DIRECTION_COLORS.length >= 16);
    const invalid = await createDirection(api, admin.cookie, {
      name: 'Неверный цвет',
      colorId: 'not-a-color',
    });
    assert.equal(invalid.status, 400);
  } finally {
    await api.close();
  }
});
