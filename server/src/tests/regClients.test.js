import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret-testsecret-test';
process.env.NODE_ENV = 'test';

import app from '../app.js';
import { connect, closeDatabase, clearDatabase } from './setupTestDB.js';
import AuditLog from '../models/AuditLog.js';
import Branch from '../models/Branch.js';
import Client from '../models/Client.js';
import User from '../models/User.js';

const URL = '/reg-clients';
let a, b, admin, ho, br, other;

const call = (method, url, user, branch) => {
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const req = request(app)[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  return branch ? req.set('X-Branch-Id', branch._id.toString()) : req;
};
const data = async (...args) => (await call(...args)).body.data;
const body = async (request) => (await request).body.data;
const account = (name, role, extra = {}) =>
  User.create({ name, email: `${name}@test.com`, password: 'Passw0rd!', role, ...extra });
const form = (extra = {}) => ({
  clientName: 'Ada (Mama) Obi', phone: '08031112222', residentialAddress: '1 Road',
  guarantorName: 'Bola Ade', guarantorPhone: '08031112223', guarantorAddress: '3 Road',
  reason: 'run_away', savingsAmount: 20000, loanAmount: 50000.5, boInCharge: 'Bo', bmInCharge: 'Bm', ...extra
});
const loanClient = (branch) => Client.create({
  union: 'U', clientName: 'Ada (Mama) Obi', clientPhone: '08031112222', guarantorName: 'Bola Ade', guarantorPhone: '08031112223',
  partnerReferrerName: 'P', partnerReferrerPhone: '08025000002', gender: 'female', branch: branch._id
});
const activity = async (url = '') => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  return (await data('get', `/audit-logs?action=HO_OPERATION${url}`, admin)).results.map((x) => x.meta);
};

beforeAll(connect);
afterAll(async () => {
  await clearDatabase();
  await closeDatabase();
});
beforeEach(async () => {
  await clearDatabase();
  [a, b] = await Branch.create([{ name: 'A', code: 'AAAAA' }, { name: 'B', code: 'BBBBB' }]);
  admin = await account('admin', 'admin');
  ho = await account('ho', 'HO');
  br = await account('br', 'BR', { branch: a._id });
  other = await account('other', 'BR', { branch: b._id });
});

describe('Reg clients', () => {
  test('balances and totals cover every matching client', async () => {
    const one = await body(call('post', URL, br).send(form()));
    expect(one.client).toMatchObject({ balance: 30000.5, branch: { name: 'A' }, reason: 'run_away' });
    await call('post', URL, br).send(form({ clientName: 'Saver', savingsAmount: 9000, loanAmount: 1000, reason: 'death' }));
    await call('post', URL, other).send(form({ savingsAmount: 0, loanAmount: 100 }));
    const mine = await data('get', `${URL}?limit=1&branchId=${b._id}`, br);
    expect(mine.clients).toHaveLength(1);
    expect(mine.clients[0].balance).toBe(-8000);
    expect(mine.totals).toEqual({ savings: 29000, loan: 51000.5, grossOutstanding: 22000.5, owedByClients: 30000.5, payableToClients: 8000 });
    expect((await data('get', URL, ho)).totals.loan).toBe(51100.5);
    expect((await data('get', `${URL}?branchId=${b._id}`, ho)).totals.grossOutstanding).toBe(100);
    expect((await data('get', `${URL}?reason=death&search=saver`, ho)).total).toBe(1);
    expect((await data('get', `${URL}/export`, br)).records.map((r) => r.balance)).toEqual([-8000, 30000.5]);
    expect((await call('get', `${URL}/export?id=${one.client._id}`, other)).status).toBe(404);
    expect((await data('get', `${URL}?search=nobody`, ho)).totals.savings).toBe(0);
  });

  test('invalid data, other branches and missing permission are refused', async () => {
    for (const bad of [{ reason: 'other' }, { savingsAmount: -1 }, { loanAmount: undefined }, { guarantorPhone: 'x' }, { bmInCharge: '' }]) {
      expect((await call('post', URL, br).send(form(bad))).status).toBe(400);
    }
    expect((await call('post', URL, ho).send(form())).status).toBe(400);
    const { client } = await body(call('post', URL, br).send(form()));
    expect((await call('put', `${URL}/${client._id}`, other).send(form())).status).toBe(403);
    expect((await call('delete', `${URL}/${client._id}`, other)).status).toBe(403);
    const source = await loanClient(a);
    expect((await call('post', URL, other).send(form({ clientId: source._id }))).status).toBe(403);
    const limited = await account('limited', 'BR', { branch: a._id, permissions: [] });
    expect((await call('post', URL, limited).send(form())).status).toBe(403);
    const edited = await body(call('put', `${URL}/${client._id}`, br).send(form({ savingsAmount: 60000 })));
    expect(edited.client.balance).toBe(-9999.5);
    expect((await call('delete', `/branches/${a._id}`, admin)).status).toBe(400);
  });

  test('a moved client leaves Loan Clients, and can come back', async () => {
    const source = await loanClient(a);
    const move = () => call('post', URL, br).send(form({ clientId: source._id }));
    const results = await Promise.all([move(), move()]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const { client } = results.find((r) => r.status === 201).body.data;
    expect((await data('get', URL, br)).total).toBe(1);
    expect((await data('get', '/clients', br)).total).toBe(0);
    expect((await data('get', '/clients/stats', ho)).totalClients).toBe(0);
    expect((await call('get', `/clients/${source._id}`, br)).status).toBe(404);
    expect((await data('get', '/recycle-bin/loan', br)).total).toBe(0);

    expect((await call('post', `${URL}/${client._id}/return`, other)).status).toBe(403);
    expect((await call('post', `${URL}/${client._id}/return`, br)).status).toBe(200);
    expect((await data('get', `/clients/${source._id}`, br)).client).toMatchObject({ clientName: 'Ada (Mama) Obi', gender: 'female' });
    expect(await data('get', '/recycle-bin/counts', br)).toEqual({ loan: 0, ajo: 0, reg: 1 });
    expect((await call('post', `/recycle-bin/reg/${client._id}/restore`, br)).status).toBe(200);
    expect((await call('post', `${URL}/${client._id}/return`, br)).status).toBe(400);
    expect((await data('get', '/clients', br)).total).toBe(1);
  });

  test('permanently deleting a moved client removes the original record too', async () => {
    const source = await loanClient(a);
    const keep = await loanClient(a);
    const { client } = await body(call('post', URL, br).send(form({ clientId: source._id })));
    await call('delete', `${URL}/${client._id}`, br);
    expect(await Client.collection.countDocuments()).toBe(2);
    expect((await call('delete', `/recycle-bin/reg/${client._id}`, admin)).status).toBe(200);
    expect((await Client.collection.find().toArray()).map((x) => x._id.toString())).toEqual([keep._id.toString()]);
  });
});

describe('Head Office activity log', () => {
  test('records who did what, for which branch; branch users and failures are not listed', async () => {
    await call('post', URL, br).send(form());
    await call('post', URL, admin, a).send(form({ clientName: '' }));
    await call('get', URL, admin, a);
    await call('post', URL, admin, b).send(form({ clientName: 'Zed' }));
    await call('post', URL, ho).send(form({ clientName: 'Direct', branchId: a._id }));
    const all = await activity();
    expect(all).toHaveLength(2);
    expect(all).toContainEqual(expect.objectContaining({ userName: 'admin', branchName: 'B', operation: 'Added Reg client', detail: 'Zed', insideBranch: true }));
    expect(all).toContainEqual(expect.objectContaining({ userName: 'ho', branchName: 'A', detail: 'Direct', insideBranch: false }));
    expect(await activity(`&branchId=${b._id}`)).toHaveLength(1);
    expect(await activity('&search=direct')).toHaveLength(1);
    expect((await call('get', '/audit-logs?action=HO_OPERATION', br)).status).toBe(403);
  });
});
