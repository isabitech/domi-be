import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret-testsecret-test';
process.env.NODE_ENV = 'test';

import app from '../app.js';
import { connect, closeDatabase, clearDatabase } from './setupTestDB.js';
import AjoWithdrawal from '../models/AjoWithdrawal.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';

let a, b, admin, reviewer, payer, helper, officer, outsider;
const URL = '/ajo-withdrawals';
const call = (method, url, user, branch) => {
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const req = request(app)[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  return branch ? req.set('X-Branch-Id', branch._id.toString()) : req;
};
const account = (name, role, extra = {}) =>
  User.create({ name, email: `${name}@test.com`, password: 'Passw0rd!', role, ...extra });
const makeForm = (finance = {}, extra = {}) => ({
  client: { name: 'Ada (Mama) Obi', phone: '08031112222', residentialAddress: '1 Road' },
  finance: { withdrawalAmount: 95000, totalContributed: 100000, charges: 5000, ...finance },
  dates: { withdrawalDate: '2026-12-01', expectedDate: '2027-01-15' },
  bank: { accountNumber: '0123456789', accountName: 'Ada Obi', bankName: 'First Bank' },
  ...extra
});
const submit = async (finance) => (await call('post', URL, officer).send(makeForm(finance))).body.data.application;
const act = (action, x, user, body = {}, branch) => call('post', `${URL}/${x._id}/${action}`, user, branch).send({ version: x.version, ...body });
const step = async (...args) => {
  const res = await act(...args);
  expect([res.status, res.body.error?.message]).toEqual([200, undefined]);
  return res.body.data.application;
};
const inbox = async (user) => (await call('get', '/notifications', user)).body.data;

beforeAll(connect);
afterAll(async () => {
  await clearDatabase();
  await closeDatabase();
});
beforeEach(async () => {
  await clearDatabase();
  [a, b] = await Branch.create([{ name: 'A', code: 'AAAAA' }, { name: 'B', code: 'BBBBB' }]);
  admin = await account('admin', 'admin');
  reviewer = await account('reviewer', 'HO', { permissions: ['ajo-withdrawals:review'] });
  payer = await account('payer', 'HO', { permissions: ['ajo-withdrawals:complete'] });
  helper = await account('helper', 'HO');
  officer = await account('officer', 'BR', { branch: a._id });
  outsider = await account('outsider', 'BR', { branch: b._id });
});

describe('Ajo withdrawals', () => {
  test('full path: submit, approve, confirm payment, with notifications', async () => {
    let x = await submit();
    expect(x).toMatchObject({ status: 'pending', totalPayable: 95000, branch: { name: 'A' }, submittedBy: { name: 'officer' }, actions: [] });
    expect(x.reference).toMatch(/^AW-\d{4}-00001$/);
    expect((await inbox(reviewer)).notifications[0]).toMatchObject({ title: 'New Ajo withdrawal awaiting approval', link: `/app/ajo-withdrawals/${x._id}` });
    expect((await inbox(helper)).unread).toBe(0);
    for (const user of [officer, helper, payer]) expect((await act('approve', x, user)).status).toBe(403);
    expect((await act('complete', x, admin)).status).toBe(403);
    x = await step('approve', x, reviewer);
    expect(x.status).toBe('approved');
    expect((await inbox(officer)).unread).toBe(1);
    expect((await inbox(payer)).unread).toBe(1);
    expect((await act('complete', x, reviewer)).status).toBe(403);
    x = await step('complete', x, payer);
    expect(x).toMatchObject({ status: 'successful', completedBy: { name: 'payer' } });
    expect(x.completedAt).toBeTruthy();
    expect(x.history.map((h) => [h.action, h.byName])).toEqual([['submitted', 'officer'], ['branch_approved_on_behalf', 'reviewer'], ['approved', 'reviewer'], ['completed', 'payer']]);
    expect((await act('complete', x, admin)).status).toBe(403);
  });

  test('the branch manager approves or rejects, and head office gives the final approval', async () => {
    const manager = await account('manager', 'BR', { branch: a._id });
    let x = await submit();
    expect((await inbox(manager)).unread).toBe(1);
    expect((await act('approve', x, outsider)).status).toBe(403);
    x = await step('approve', x, manager);
    expect(x).toMatchObject({ status: 'pending', branchApprovedBy: { name: 'manager' }, branchApprovedOnBehalf: false });
    x = await step('approve', x, reviewer);
    expect(x.history.map((h) => h.action)).toEqual(['submitted', 'branch_approved', 'approved']);
    const y = await step('reject', await submit(), manager, { reason: 'Wrong amount' });
    expect(y).toMatchObject({ status: 'rejected', rejectedStage: 'branch' });
    const { records } = (await call('get', `${URL}/export?status=approved`, officer)).body.data;
    expect(records).toMatchObject([{ reference: x.reference, bank: { bankName: 'First Bank' } }]);
    expect((await call('get', `${URL}/export?id=${x._id}`, outsider)).status).toBe(404);
  });

  test('nobody approves what they submitted, except the head office admin', async () => {
    const clerk = await account('clerk', 'HO', { permissions: ['ajo-withdrawals:submit', 'ajo-withdrawals:branch-approve', 'ajo-withdrawals:review'] });
    const manager = await account('manager', 'BR', { branch: a._id });
    const submitAs = async (user) => (await call('post', URL, user, a).send(makeForm())).body.data.application;
    let x = await submitAs(clerk);
    expect((await act('approve', x, clerk)).status).toBe(403);
    x = await step('approve', x, manager);
    expect((await act('approve', x, clerk)).status).toBe(403);
    expect((await step('approve', x, reviewer)).status).toBe('approved');
    expect((await step('approve', await submitAs(admin), admin)).status).toBe('approved');
  });

  test('the payable amount is always calculated by the server and bad input is refused', async () => {
    const forged = (await call('post', URL, officer).send({ ...makeForm({ charges: 1000.55 }), totalPayable: 1, status: 'successful' })).body.data.application;
    expect(forged).toMatchObject({ status: 'pending', totalPayable: 98999.45 });
    const bad = [
      makeForm({ charges: -1 }), makeForm({ totalContributed: undefined }), makeForm({ withdrawalAmount: 0 }),
      makeForm({}, { dates: { withdrawalDate: '2026-02-30', expectedDate: '2026-03-01' } }),
      makeForm({}, { dates: { withdrawalDate: '2026-02-20' } }),
      makeForm({}, { bank: { accountNumber: '12', accountName: 'x', bankName: 'y' } }),
      makeForm({}, { client: { name: '', phone: '08031112222', residentialAddress: 'x' } })
    ];
    for (const body of bad) expect((await call('post', URL, officer).send(body)).status).toBe(400);
  });

  test('edit, reject, correct and resubmit keep the original and the full history', async () => {
    const edit = (x, user, body) => call('put', `${URL}/${x._id}`, user).send({ ...body, version: x.version });
    let x = await submit();
    expect((await edit(x, officer, makeForm())).status).toBe(403);
    x = (await edit(x, reviewer, makeForm({ charges: 6000 }))).body.data.application;
    expect(x.history.at(-1).changes).toEqual([
      { field: 'finance.charges', from: 5000, to: 6000 }, { field: 'totalPayable', from: 95000, to: 94000 }
    ]);
    expect((await act('reject', x, reviewer)).status).toBe(400);
    x = await step('reject', x, reviewer, { reason: 'Wrong bank' });
    x = (await call('get', `${URL}/${x._id}`, officer)).body.data.application;
    expect(x).toMatchObject({ rejectionReason: 'Wrong bank', actions: ['edit', 'resubmit'] });
    x = (await edit(x, officer, makeForm({ charges: 6000 }, { bank: { ...makeForm().bank, bankName: 'GTBank' } }))).body.data.application;
    x = await step('resubmit', x, officer);
    expect(x.status).toBe('pending');
    expect(x.rejectionReason).toBeFalsy();
    expect(x.original).toMatchObject({ totalPayable: 95000, bank: { bankName: 'First Bank' } });
    expect(x.history.map((h) => h.action)).toEqual(['submitted', 'edited', 'rejected', 'edited', 'resubmitted']);
    const results = await Promise.all([act('approve', x, reviewer), act('reject', x, admin, { reason: 'No good' })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    // a rejection adds one entry; an approval on behalf adds two
    expect([6, 7]).toContain((await AjoWithdrawal.findById(x._id)).history.length);
  });

  test('branches are separated and access follows permissions', async () => {
    const x = await submit();
    expect((await call('get', `${URL}/${x._id}`, outsider)).status).toBe(403);
    expect((await call('get', `${URL}?branchId=${a._id}`, outsider)).body.data.total).toBe(0);
    const listed = (await call('get', `${URL}?status=pending&search=(mama)`, helper)).body.data.applications[0];
    expect(listed.reference).toBe(x.reference);
    expect(listed.bank || listed.original).toBeUndefined();
    const none = await account('none', 'BR', { branch: a._id, permissions: ['loans:view'] });
    expect((await call('get', URL, none)).status).toBe(403);
    const viewer = await account('viewer', 'BR', { branch: a._id, permissions: ['ajo-withdrawals:view'] });
    expect((await call('get', URL, viewer)).status).toBe(200);
    expect((await call('post', URL, viewer).send(makeForm())).status).toBe(403);
    expect((await call('post', URL, admin).send(makeForm())).status).toBe(403);
    expect((await call('post', URL, admin, b).send(makeForm())).status).toBe(201);
    const stats = (await call('get', `${URL}/stats`, admin)).body.data;
    expect(stats.totals).toEqual({ pending: 2, approved: 0, rejected: 0, successful: 0 });
    expect(stats.branches.map((s) => s.pending)).toEqual([1, 1]);
    expect((await call('delete', `/branches/${a._id}`, admin)).status).toBe(400);
  });
});
