import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret-testsecret-test';
process.env.NODE_ENV = 'test';

import app from '../app.js';
import { connect, closeDatabase, clearDatabase } from './setupTestDB.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import AjoClient from '../models/AjoClient.js';
import Photo from '../models/Photo.js';

const API = '/api/v1';
let a, b, c, admin, ho, br;

const call = (method, url, user, branch) => {
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const req = request(app)[method](`${API}${url}`).set('Authorization', `Bearer ${token}`);
  return branch ? req.set('X-Branch-Id', branch._id.toString()) : req;
};
const account = (name, role, extra = {}) =>
  User.create({ name, email: `${name}@test.com`, password: 'Passw0rd!', role, ...extra });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const form = {
  clientName: 'Ada (Mama) Obi', phone: '08031112222', residentialAddress: '1 Road', averageContribution: 500,
  nextOfKinName: 'Kin', nextOfKinPhone: '08031112223', nextOfKinAddress: '2 Road',
  ajoType: 'weekly', joiningDate: '2026-01-05', boInCharge: 'Bo Officer', bmInCharge: 'Bm Manager'
};

beforeAll(connect);
afterAll(async () => {
  await clearDatabase();
  await closeDatabase();
});
beforeEach(async () => {
  await clearDatabase();
  [a, b, c] = await Branch.create([
    { name: 'A', code: 'AAAAA' }, { name: 'B', code: 'BBBBB' }, { name: 'C', code: 'CCCCC' }
  ]);
  admin = await account('admin', 'admin');
  ho = await account('ho', 'HO');
  br = await account('br', 'BR', { branch: a._id, branches: [a._id, b._id] });
});

describe('Ajo clients', () => {
  test('branch registers a client and head office sees it at once', async () => {
    const res = await call('post', '/ajo-clients', br).send({ ...form, branchId: c._id });
    expect(res.status).toBe(201);
    expect(res.body.data.client).toMatchObject({ ...form, branch: { name: 'A' } });
    const list = await call('get', '/ajo-clients?search=(mama)', ho);
    expect(list.body.data.total).toBe(1);
    const stats = (await call('get', '/ajo-clients/stats', ho)).body.data;
    expect(stats.totalClients).toBe(1);
    expect(stats.branches.map((x) => [x.branchName, x.totalClients])).toEqual([['A', 1], ['B', 0], ['C', 0]]);
    expect((await call('get', `/ajo-clients?branchId=${b._id}`, admin)).body.data.total).toBe(0);
  });

  test('branches cannot see or edit each other\'s clients or photographs', async () => {
    const id = (await call('post', '/ajo-clients', admin, c).send({ ...form, photo: PNG })).body.data.client._id;
    for (const url of [`/ajo-clients/${id}`, `/ajo-clients/${id}/photo`]) {
      expect((await call('get', url, br)).status).toBe(403);
      expect((await call('get', url, ho)).status).toBe(200);
    }
    expect((await call('put', `/ajo-clients/${id}`, br).send({ phone: '08030000000' })).status).toBe(403);
    expect((await call('get', `/ajo-clients?branchId=${c._id}`, br)).body.data.total).toBe(0);
    expect((await call('get', '/ajo-clients/stats', br)).body.data.branches).toHaveLength(1);
  });

  test('type, joining date and downloads', async () => {
    const { joiningDate, ...rest } = form;
    const one = (await call('post', '/ajo-clients', br).send(rest)).body.data.client;
    expect(one.joiningDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await call('post', '/ajo-clients', admin, c).send({ ...form, ajoType: 'fixed_term' });
    expect((await call('get', '/ajo-clients?ajoType=fixed_term', ho)).body.data.total).toBe(1);
    const get = async (query, user) => call('get', `/ajo-clients/export${query}`, user);
    expect((await get('', ho)).body.data.records).toHaveLength(2);
    expect((await get(`?branchId=${c._id}`, ho)).body.data.records.map((r) => r.ajoType)).toEqual(['fixed_term']);
    expect((await get(`?branchId=${c._id}`, br)).body.data.records.map((r) => r._id)).toEqual([one._id]);
    expect((await get(`?id=${one._id}`, admin)).body.data.records[0]).toMatchObject({ createdBy: { name: 'br' }, boInCharge: 'Bo Officer' });
  });

  test('photograph can be added, replaced, kept and removed', async () => {
    const id = (await call('post', '/ajo-clients', br).send({ ...form, photo: PNG })).body.data.client._id;
    const image = await call('get', `/ajo-clients/${id}/photo`, br);
    expect(image.headers['content-type']).toBe('image/png');
    await call('put', `/ajo-clients/${id}`, br).send({ photo: PNG });
    expect(await Photo.countDocuments()).toBe(1);
    await call('put', `/ajo-clients/${id}`, br).send({ averageContribution: 900 });
    expect((await AjoClient.findById(id)).photo).not.toBeNull();
    await call('put', `/ajo-clients/${id}`, br).send({ photo: null });
    expect(await Photo.countDocuments()).toBe(0);
    expect((await call('get', `/ajo-clients/${id}/photo`, br)).status).toBe(404);
  });

  test('invalid data, fake images, duplicates and missing permission are refused', async () => {
    const post = (body, user = br) => call('post', '/ajo-clients', user).send({ ...form, ...body });
    expect((await post({ clientName: '' })).status).toBe(400);
    for (const bad of [{ ajoType: 'yearly' }, { ajoType: undefined }, { joiningDate: '2999-01-01' }, { boInCharge: '' }]) {
      expect((await post(bad)).status).toBe(400);
    }
    expect((await post({ averageContribution: -1 })).status).toBe(400);
    expect((await post({ photo: 'data:image/svg+xml;base64,PHN2Zz4=' })).status).toBe(400);
    expect((await post({ photo: 'data:image/png;base64,PHN2Zz4=' })).status).toBe(400);
    expect((await post({})).status).toBe(201);
    expect((await post({ clientName: 'ada (mama) obi' })).status).toBe(409);
    expect((await post({}, ho)).status).toBe(400);
    const limited = await account('limited', 'BR', { branch: b._id, permissions: [] });
    expect((await post({}, limited)).status).toBe(403);
    expect((await call('get', '/ajo-clients', limited)).status).toBe(200);
  });
});
