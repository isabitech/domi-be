import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret-testsecret-test';
process.env.NODE_ENV = 'test';

import app from '../app.js';
import { connect, closeDatabase, clearDatabase } from './setupTestDB.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import AjoClient from '../models/AjoClient.js';
import Client from '../models/Client.js';
import AuditLog from '../models/AuditLog.js';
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

const loanClient = (branch, extra = {}) => Client.create({
  union: 'U', clientName: 'Bola', clientPhone: '08025000000', guarantorName: 'G', guarantorPhone: '08025000001',
  partnerReferrerName: 'P', partnerReferrerPhone: '08025000002', branch: branch._id, ...extra
});
const ajoClient = (branch, extra = {}) => AjoClient.create({ ...form, branch: branch._id, ...extra });

describe('Recycle Bin', () => {
  test('a deleted loan client leaves every list and count, and comes back on restore', async () => {
    const one = await loanClient(a, { gender: 'male' });
    await loanClient(a, { clientName: 'Stays' });
    expect((await call('delete', `/clients/${one._id}`, br)).status).toBe(200);

    expect((await call('get', '/clients', ho)).body.data.total).toBe(1);
    expect((await call('get', `/clients/${one._id}`, ho)).status).toBe(404);
    expect((await call('get', '/clients/stats', ho)).body.data).toMatchObject({ totalClients: 1, gender: { male: 0 } });
    expect((await call('get', '/clients/summary', ho)).body.data.totalClients).toBe(1);
    const branchList = (await call('get', '/branches', ho)).body.data.branches;
    expect(branchList.find((x) => x.name === 'A').totalClients).toBe(1);
    const dashboard = JSON.stringify((await call('get', '/dashboard/ho', ho)).body.data);
    expect(dashboard).toContain('"totalClients":1');
    expect(dashboard).not.toContain('"totalClients":2');

    const bin = (await call('get', '/recycle-bin/loan', br)).body.data;
    expect(bin.records[0]).toMatchObject({ clientName: 'Bola', phone: '08025000000', branch: { name: 'A' }, deletedBy: { name: 'br' } });
    expect((await call('post', `/recycle-bin/loan/${one._id}/restore`, br)).status).toBe(200);
    const back = (await call('get', `/clients/${one._id}`, br)).body.data.client;
    expect(back).toMatchObject({ clientName: 'Bola', gender: 'male', branch: { name: 'A' }, deletedAt: null });
    expect((await call('get', '/recycle-bin/counts', br)).body.data).toEqual({ loan: 0, ajo: 0, reg: 0 });
  });

  test('branches only reach their own bin; head office searches all branches', async () => {
    const mine = await ajoClient(a);
    const other = await ajoClient(c, { phone: '08099999999' });
    await call('delete', `/ajo-clients/${mine._id}`, br);
    expect((await call('delete', `/ajo-clients/${other._id}`, br)).status).toBe(403);
    await call('delete', `/ajo-clients/${other._id}`, ho);
    expect((await call('get', '/ajo-clients/stats', ho)).body.data.totalClients).toBe(0);

    const own = (await call('get', `/recycle-bin/ajo?branchId=${c._id}`, br)).body.data;
    expect(own.records.map((x) => x.branch.name)).toEqual(['A']);
    expect((await call('post', `/recycle-bin/ajo/${other._id}/restore`, br)).status).toBe(403);
    expect((await call('get', '/recycle-bin/ajo?search=mama', ho)).body.data.total).toBe(2);
    const found = (await call('get', '/recycle-bin/ajo?search=0809999', ho)).body.data;
    expect(found.records.map((x) => x.branch.name)).toEqual(['C']);
    expect((await call('post', `/recycle-bin/ajo/${other._id}/restore`, ho)).status).toBe(200);
  });

  test('deleted clients can be downloaded without restoring them', async () => {
    const mine = await ajoClient(a);
    const other = await ajoClient(c, { phone: '08099999999' });
    for (const client of [mine, other]) await call('delete', `/ajo-clients/${client._id}`, ho);
    const names = async (query, user) => (await call('get', `/recycle-bin/ajo/export${query}`, user)).body.data?.records.map((r) => r.branch.name);
    expect((await names('', ho)).sort()).toEqual(['A', 'C']);
    expect(await names('', br)).toEqual(['A']);
    expect(await names(`?id=${mine._id}`, br)).toEqual(['A']);
    expect((await call('get', `/recycle-bin/ajo/export?id=${other._id}`, br)).status).toBe(404);
    expect((await call('get', '/recycle-bin/counts', ho)).body.data.ajo).toBe(2);
  });

  test('restore refuses duplicates, active records and missing branches', async () => {
    const old = await ajoClient(a);
    await call('delete', `/ajo-clients/${old._id}`, br);
    const again = await call('post', '/ajo-clients', br).send(form);
    expect(again.status).toBe(201);
    expect((await call('post', `/recycle-bin/ajo/${old._id}/restore`, br)).status).toBe(409);
    expect((await call('post', `/recycle-bin/ajo/${again.body.data.client._id}/restore`, br)).status).toBe(404);
    const orphan = await loanClient(c);
    await call('delete', `/clients/${orphan._id}`, ho);
    await Branch.deleteOne({ _id: c._id });
    expect((await call('post', `/recycle-bin/loan/${orphan._id}/restore`, ho)).status).toBe(400);
  });

  test('permanent deletion needs the authority and only works from the bin', async () => {
    const id = (await call('post', '/ajo-clients', br).send({ ...form, photo: PNG })).body.data.client._id;
    expect((await call('delete', `/recycle-bin/ajo/${id}`, admin)).status).toBe(404);
    await call('delete', `/ajo-clients/${id}`, br);
    expect((await call('delete', `/recycle-bin/ajo/${id}`, br)).status).toBe(403);
    expect((await call('delete', `/recycle-bin/ajo/${id}`, ho)).status).toBe(403);
    await User.updateOne({ _id: ho._id }, { permissions: ['recycle-bin:purge'] });
    expect((await call('post', `/recycle-bin/ajo/${id}/restore`, ho)).status).toBe(403);
    expect((await call('delete', `/recycle-bin/ajo/${id}`, ho)).status).toBe(200);
    expect(await AjoClient.collection.countDocuments()).toBe(0);
    expect(await Photo.countDocuments()).toBe(0);
    const second = await loanClient(a);
    await call('delete', `/clients/${second._id}`, br);
    expect((await call('delete', `/recycle-bin/loan/${second._id}`, admin)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await AuditLog.countDocuments({ action: 'PERMANENT_DELETE' })).toBe(2);
    expect((await call('get', '/recycle-bin/other', admin)).status).toBe(400);
  });
});
