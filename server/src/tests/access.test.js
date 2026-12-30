import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret-testsecret-test';
process.env.NODE_ENV = 'test';

import app from '../app.js';
import { connect, closeDatabase, clearDatabase } from './setupTestDB.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import Client from '../models/Client.js';
import DailyOperations from '../models/DailyOperations.js';

const API = '/api/v1';
let a, b, c, admin, ho, br;

const call = (method, url, user, branch) => {
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const req = request(app)[method](`${API}${url}`).set('Authorization', `Bearer ${token}`);
  return branch ? req.set('X-Branch-Id', branch._id.toString()) : req;
};
const account = (name, role, extra = {}) =>
  User.create({ name, email: `${name}@test.com`, password: 'Passw0rd!', role, ...extra });
const client = (branch, clientName) => Client.create({
  union: 'U', clientName, clientPhone: '08025000000', guarantorName: 'G', guarantorPhone: '08025000001',
  partnerReferrerName: 'P', partnerReferrerPhone: '08025000002', branch: branch._id
});
const names = (res) => res.body.data.clients.map((x) => x.clientName).sort();
const newUser = { username: 'newuser', email: 'new@test.com', password: 'Passw0rd!' };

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
  await client(a, 'inA'); await client(b, 'inB'); await client(c, 'inC');
});

describe('Branch switching', () => {
  test('branch user works in one assigned branch at a time', async () => {
    expect(names(await call('get', '/clients', br))).toEqual(['inA']);
    expect(names(await call('get', '/clients', br, b))).toEqual(['inB']);
    const me = await call('get', '/auth/me', br, b);
    expect(me.body.data).toMatchObject({ role: 'BR', accountRole: 'BR', branchName: 'B' });
    expect(me.body.data.branches).toHaveLength(2);
  });

  test('branch user cannot select an unassigned or malformed branch', async () => {
    const res = await call('get', '/clients', br, c);
    expect(res.status).toBe(403);
    expect(res.body.error.details.reason).toBe('BRANCH_ACCESS');
    expect((await call('get', '/clients', br).set('X-Branch-Id', 'nope')).status).toBe(403);
  });

  test('accounts with only the old single branch field still work', async () => {
    const old = await account('old', 'BR', { branch: c._id });
    expect(names(await call('get', '/clients', old))).toEqual(['inC']);
    expect(names(await call('get', '/clients', old, c))).toEqual(['inC']);
    expect((await call('get', '/clients', old, a)).status).toBe(403);
  });

  test.each(['admin', 'ho'])('%s sees all branches and can enter any branch', async (who) => {
    const user = who === 'admin' ? admin : ho;
    expect(names(await call('get', '/clients', user))).toEqual(['inA', 'inB', 'inC']);
    expect((await call('get', '/auth/me', user)).body.data).toMatchObject({ role: 'HO', accountRole: user.role });
    expect(names(await call('get', '/clients', user, c))).toEqual(['inC']);
    expect((await call('get', '/auth/me', user, c)).body.data)
      .toMatchObject({ role: 'BR', accountRole: user.role, inBranchWorkspace: true, branchName: 'C' });
    expect((await call('get', '/dashboard/branch', user, c)).status).toBe(200);
    expect((await User.findById(user._id)).role).toBe(user.role);
  });

  test('branch user cannot submit another branch\'s daily operations', async () => {
    const ops = await DailyOperations.create({ branch: c._id, user: admin._id, date: new Date() });
    expect((await call('patch', `/operations/daily/${ops._id}/submit`, br)).status).toBe(403);
  });
});

describe('Admin-only areas', () => {
  test('only the admin can manage accounts and see investors', async () => {
    for (const user of [ho, br]) {
      expect((await call('get', '/users', user)).status).toBe(403);
      expect((await call('get', '/investors', user)).status).toBe(403);
      expect((await call('post', '/auth/register', user)
        .send({ name: 'Sneaky', email: 's@test.com', password: 'Passw0rd!', role: 'HO' })).status).toBe(403);
      expect((await call('put', `/users/${user._id}`, user).send({ role: 'admin' })).status).toBe(403);
      expect((await call('delete', `/branches/${c._id}`, user)).status).toBe(403);
    }
    expect((await call('get', '/users', admin)).status).toBe(200);
    expect((await call('get', '/investors', admin)).status).toBe(200);
  });

  test('stored manager passwords are never returned', async () => {
    await Branch.updateOne({ _id: a._id }, { managerPassword: 'plain-secret' });
    for (const url of ['/branches', `/branches/${a._id}`]) {
      const res = await call('get', url, br);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('plain-secret');
    }
  });

  test('the last active admin cannot be removed or demoted', async () => {
    expect((await call('delete', `/users/${admin._id}`, admin)).status).toBe(400);
    expect((await call('put', `/users/${admin._id}`, admin).send({ role: 'HO' })).status).toBe(400);
    expect((await call('put', `/users/${admin._id}`, admin).send({ status: 'inactive' })).status).toBe(400);
  });
});

describe('Assigned responsibilities', () => {
  test('admin creates a branch user with several branches and limited permissions', async () => {
    const res = await call('post', '/users', admin)
      .send({ ...newUser, name: 'New', role: 'BR', branchIds: [b._id, c._id], permissions: ['cashbook:create'] });
    expect(res.status).toBe(201);
    const created = await User.findById(res.body.data.user._id);
    expect(created.branches).toHaveLength(2);
    expect(names(await call('get', '/clients', created, c))).toEqual(['inC']);
    expect((await call('delete', `/clients/${(await Client.findOne({ branch: c._id }))._id}`, created, c)).status).toBe(403);

    await call('put', `/users/${created._id}`, admin).send({ permissions: ['clients:manage'], branchIds: [c._id] });
    expect((await call('get', '/clients', created, b)).status).toBe(403);
    expect((await call('delete', `/clients/${(await Client.findOne({ branch: c._id }))._id}`, created)).status).toBe(200);
  });

  test('invalid assignments are rejected', async () => {
    const post = (body) => call('post', '/users', admin).send({ ...newUser, name: 'New', ...body });
    expect((await post({ role: 'BR' })).status).toBe(400);
    expect((await post({ role: 'BR', branchIds: ['64b000000000000000000000'] })).status).toBe(400);
    expect((await post({ role: 'BR', branchIds: [a._id], permissions: ['staff:manage'] })).status).toBe(400);
    expect((await post({ role: 'HO', permissions: ['investors:manage'] })).status).toBe(400);
  });

  test('head office user is limited to assigned responsibilities', async () => {
    expect((await call('get', '/staff', ho)).status).toBe(200);
    await User.updateOne({ _id: ho._id }, { permissions: [] });
    expect((await call('get', '/staff', ho)).status).toBe(403);
    expect((await call('get', '/audit-logs', ho)).status).toBe(403);
    expect((await call('get', '/dashboard/ho', ho)).status).toBe(200);
  });

  test('deleting a branch keeps users who still have another branch', async () => {
    const only = await account('only', 'BR', { branch: a._id });
    expect((await call('delete', `/branches/${a._id}`, admin)).status).toBe(200);
    expect(await User.findById(only._id)).toBeNull();
    const kept = await User.findById(br._id);
    expect(kept.branch.toString()).toBe(b._id.toString());
    expect(kept.branches).toHaveLength(1);
  });
});

describe('Client information additions', () => {
  const extra = { clientAddress: '1 Road', guarantorAddress: '2 Road', gender: 'female', loanType: 'market', dueDate: '2027-01-31' };
  const base = {
    union: 'U', clientName: 'New', clientPhone: '08025000000', guarantorName: 'G', guarantorPhone: '08025000001',
    partnerReferrerName: 'P', partnerReferrerPhone: '08025000002', boInCharge: 'Bo', bmInCharge: 'Bm'
  };

  test('new fields are saved, optional and can be cleared', async () => {
    const res = await call('post', '/clients', br).send({ ...base, ...extra });
    expect(res.status).toBe(201);
    expect(res.body.data.client).toMatchObject({ ...extra, dueDate: '2027-01-31T00:00:00.000Z' });
    const id = res.body.data.client._id;
    const cleared = await call('put', `/clients/${id}`, br).send({ loanType: null, dueDate: null });
    expect(cleared.status).toBe(200);
    const saved = await Client.findById(id);
    expect(saved.loanType).toBeUndefined();
    expect(saved.dueDate).toBeNull();
    expect(saved.gender).toBe('female');
    expect((await call('post', '/clients', br).send(base)).status).toBe(201);
    expect((await call('post', '/clients', br).send({ ...base, loanType: 'weekly' })).status).toBe(400);
  });

  test('statistics cover all branches, one branch, or the user\'s own branch', async () => {
    await call('post', '/clients', br).send({ ...base, ...extra });
    await call('post', '/clients', br, b).send({ ...base, gender: 'male', loanType: 'daily' });
    const all = (await call('get', '/clients/stats', ho)).body.data;
    expect(all).toMatchObject({
      totalClients: 5,
      gender: { male: 1, female: 1, notRecorded: 3 },
      loanTypes: { daily: 1, market: 1, business: 0, emergency: 0, investment_backup: 0, notRecorded: 3 }
    });
    await Client.updateOne({ clientName: 'inC' }, { status: 'inactive', clientCategory: 'savings_only' });
    expect((await call('get', '/clients/stats', ho)).body.data).toMatchObject({
      status: { active: 4, inactive: 1 }, categories: { savings_only: 1, loan_only: 0, loan_and_savings: 0 }
    });
    expect(all.branches.map((x) => [x.branchName, x.totalClients])).toEqual([['A', 2], ['B', 2], ['C', 1]]);
    expect((await call('get', `/clients/stats?branchId=${b._id}`, ho)).body.data).toMatchObject({ totalClients: 2, gender: { male: 1, female: 0 } });
    const own = (await call('get', `/clients/stats?branchId=${b._id}`, br)).body.data;
    expect(own).toMatchObject({ totalClients: 2, gender: { male: 0, female: 1 } });
    expect(own.branches).toHaveLength(1);
  });
});
