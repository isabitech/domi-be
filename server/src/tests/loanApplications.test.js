import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret-testsecret-test';
process.env.NODE_ENV = 'test';

import app from '../app.js';
import { connect, closeDatabase, clearDatabase } from './setupTestDB.js';
import { runStartupMigrations } from '../services/startupMigrations.js';
import AuditLog from '../models/AuditLog.js';
import Branch from '../models/Branch.js';
import Cashbook1 from '../models/Cashbook1.js';
import DisbursementRoll from '../models/DisbursementRoll.js';
import LoanApplication from '../models/LoanApplication.js';
import User from '../models/User.js';
import { lagosDay } from '../utils/lagosDate.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const today = lagosDay();
let a, b, admin, officer, manager, outsider, reviewer, helper;

const call = (method, url, user, branch) => {
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const req = request(app)[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  return branch ? req.set('X-Branch-Id', branch._id.toString()) : req;
};
const account = (name, role, extra = {}) =>
  User.create({ name, email: `${name}@test.com`, password: 'Passw0rd!', role, ...extra });

const makeForm = (loan = {}, extra = {}) => ({
  borrower: {
    fullName: 'Ada (Mama) Obi', phone: '08031112222', gender: 'female', idType: 'nin', idNumber: '12345678901',
    residentialAddress: '1 Road', businessAddress: '2 Market', occupation: 'Trader', age: 40, dependants: 3,
    maritalStatus: 'married', businessDuration: '5 years', averageMonthlyIncome: 200000, religion: 'Christianity',
    membershipDate: '2024-01-10', loanNumber: 'L-7'
  },
  guarantor: {
    fullName: 'Bola Ade', phone: '08031112223', residentialAddress: '3 Road', businessAddress: '4 Market',
    occupation: 'Tailor', age: 45, dependants: 2, relationship: 'Sister'
  },
  previousLoan: { lastLoanDate: '2025-03-01', lastLoanAmount: 100000, currentSavingsBalance: 45000 },
  loan: {
    amountApplied: 500000, loanType: 'market', outstandingLoan: 50000, savings: 25000.1, insurance: 5000.2,
    form: 1000, registration: 2000, fines: 500, ...loan
  },
  bank: { accountNumber: '0123456789', accountName: 'Ada Obi', bankName: 'First Bank' },
  ...extra
});

const submit = async (loan, extra) =>
  (await call('post', '/loans', officer).send(makeForm(loan, extra))).body.data.application;
const act = (action, application, user, body = {}, branch) =>
  call('post', `/loans/${application._id}/${action}`, user, branch).send({ version: application.version, ...body });
const step = async (...args) => {
  const res = await act(...args);
  expect([res.status, res.body.error?.message]).toEqual([200, undefined]);
  return res.body.data.application;
};
const complete = async (loan, date) => {
  let x = await submit(loan);
  x = await step('approve', x, manager);
  x = await step('approve', x, reviewer);
  if (date) await LoanApplication.updateOne({ _id: x._id }, { approvedAt: new Date(`${date}T08:00:00Z`) });
  return step('disburse', x, admin, date ? { disbursementDate: date } : {});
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
  reviewer = await account('reviewer', 'HO', { permissions: ['loans:review'] });
  helper = await account('helper', 'HO');
  officer = await account('officer', 'BR', { branch: a._id });
  manager = await account('manager', 'BR', { branch: a._id });
  outsider = await account('outsider', 'BR', { branch: b._id });
});

describe('Loan applications', () => {
  test('full path: submit, first approval, final approval, disbursement', async () => {
    let x = await submit();
    expect(x).toMatchObject({
      reference: `LN-${today.slice(0, 4)}-00001`, status: 'pending', branch: { name: 'A' },
      totalDeductions: 83500.3, netPayable: 416499.7, submittedBy: { name: 'officer' }, actions: []
    });
    const own = await act('approve', x, officer);
    expect(own.status).toBe(403);
    expect(own.body.error.message).toMatch(/submitted this application/);
    expect((await act('approve', x, helper)).status).toBe(403);

    x = await step('approve', x, manager);
    expect(x).toMatchObject({ status: 'pending', branchApprovedBy: { name: 'manager' }, branchApprovedOnBehalf: false, actions: [] });
    expect((await act('reject', x, manager, { reason: 'Changed my mind' })).status).toBe(403);
    expect((await act('approve', x, manager)).status).toBe(403);
    expect((await act('approve', x, helper)).status).toBe(403);
    expect((await act('disburse', x, admin)).status).toBe(403);
    x = await step('approve', x, reviewer);
    expect(x).toMatchObject({ status: 'approved', approvedBy: { name: 'reviewer' }, actions: [] });
    expect((await act('disburse', x, reviewer)).status).toBe(403);
    x = await step('disburse', x, admin);
    expect(x).toMatchObject({ status: 'successful', disbursedBy: { name: 'admin' }, disbursementDate: today });
    expect(x.history.map((h) => [h.action, h.byName])).toEqual([
      ['submitted', 'officer'], ['branch_approved', 'manager'], ['approved', 'reviewer'], ['disbursed', 'admin']
    ]);
    expect((await act('disburse', x, admin)).status).toBe(403);
    expect(await Cashbook1.countDocuments()).toBe(0);
  });

  test('net amount may be zero or negative, but invalid fields are refused', async () => {
    expect((await submit({ amountApplied: 83500.3 })).netPayable).toBe(0);
    expect((await submit({ amountApplied: 1000 })).netPayable).toBe(-82500.3);
    const bad = [
      makeForm({ loanType: 'other' }), makeForm({ fines: -1 }), makeForm({ insurance: undefined }), makeForm({ amountApplied: 0 }),
      makeForm({}, { bank: { accountNumber: '123', accountName: 'x', bankName: 'y' } }),
      makeForm({}, { borrower: { ...makeForm().borrower, idNumber: '' } }),
      makeForm({}, { borrower: { ...makeForm().borrower, membershipDate: '2999-01-01' } }),
      makeForm({}, { previousLoan: { lastLoanDate: null, lastLoanAmount: null } })
    ];
    for (const body of bad) expect((await call('post', '/loans', officer).send(body)).status).toBe(400);
    const first = await submit({}, { previousLoan: { currentSavingsBalance: 0 } });
    expect(first.previousLoan).toEqual({ lastLoanDate: null, lastLoanAmount: null, currentSavingsBalance: 0 });
    // Calculated values and the status cannot be set from outside.
    const forged = await submit({ netPayable: 1 }, { status: 'approved', netPayable: 9, totalDeductions: 0 });
    expect(forged).toMatchObject({ status: 'pending', netPayable: 416499.7 });
  });

  test('head office edits while pending; branch corrects a rejected application; everything stays in the history', async () => {
    let x = await submit({}, { photo: PNG });
    const edit = (application, user, body) =>
      call('put', `/loans/${application._id}`, user).send({ ...body, version: application.version });
    expect((await edit(x, officer, makeForm())).status).toBe(403);
    x = await step('approve', x, manager);
    expect((await edit(x, manager, makeForm())).status).toBe(403);
    x = (await edit(x, reviewer, makeForm({ fines: 1500 }, { photo: PNG }))).body.data.application;
    expect(x).toMatchObject({ status: 'pending', netPayable: 415499.7 });
    expect(x.history.at(-1)).toMatchObject({ action: 'edited', byName: 'reviewer' });
    expect(x.history.at(-1).changes.map((c) => c.field)).toEqual(['loan.fines', 'photo', 'totalDeductions', 'netPayable']);
    expect(x.original).toMatchObject({ loan: { fines: 500 }, netPayable: 416499.7 });
    for (const photo of [x.photo, x.original.photo]) {
      expect((await call('get', `/loans/${x._id}/photo/${photo}`, manager)).status).toBe(200);
      expect((await call('get', `/loans/${x._id}/photo/${photo}`, outsider)).status).toBe(403);
    }

    expect((await act('reject', x, reviewer)).status).toBe(400);
    x = await step('reject', x, reviewer, { reason: 'Wrong account name' });
    const seen = (await call('get', `/loans/${x._id}`, officer)).body.data.application;
    expect(seen).toMatchObject({ status: 'rejected', rejectedStage: 'head_office', rejectionReason: 'Wrong account name', actions: ['edit', 'resubmit'] });
    x = (await edit(seen, officer, makeForm({ fines: 1500 }, { bank: { ...makeForm().bank, accountName: 'Ada M Obi' } }))).body.data.application;
    expect(x.status).toBe('rejected');
    x = await step('resubmit', x, officer);
    expect(x.status).toBe('pending');
    expect(x.branchApprovedAt).toBeUndefined();
    expect(x.rejectionReason).toBeFalsy();
    expect((await act('approve', x, officer)).status).toBe(403);
    expect(x.history.map((h) => h.action)).toEqual(['submitted', 'branch_approved', 'edited', 'rejected', 'edited', 'resubmitted']);
    expect(x.history[3].note).toBe('Wrong account name');
    expect(x.original.bank.accountName).toBe('Ada Obi');
  });

  test('head office may approve for a delayed branch manager, and the record says so', async () => {
    let x = await submit();
    x = await step('approve', x, reviewer);
    expect(x).toMatchObject({
      status: 'approved', approvedBy: { name: 'reviewer' }, branchApprovedBy: { name: 'reviewer' }, branchApprovedOnBehalf: true
    });
    expect(x.history.map((h) => [h.action, h.byName])).toEqual([
      ['submitted', 'officer'], ['branch_approved_on_behalf', 'reviewer'], ['approved', 'reviewer']
    ]);
    expect((await act('approve', x, manager)).status).toBe(403);

    // The manager rejects independently; the branch then corrects it.
    let y = await step('reject', await submit(), manager, { reason: 'Wrong address' });
    expect(y).toMatchObject({ status: 'rejected', rejectedStage: 'branch' });
    expect((await act('approve', y, reviewer)).status).toBe(403);
    y = await step('resubmit', y, officer);
    // From inside the branch, head office gives only the first approval.
    y = (await act('approve', y, admin, {}, a)).body.data.application;
    expect(y).toMatchObject({ status: 'pending', branchApprovedBy: { name: 'admin' }, branchApprovedOnBehalf: true });
    expect((await step('approve', y, reviewer)).branchApprovedBy.name).toBe('admin');

  });

  test('nobody approves what they submitted, except the head office admin', async () => {
    const clerk = await account('clerk', 'HO', { permissions: ['loans:submit', 'loans:branch-approve', 'loans:review'] });
    const submitAs = async (user) => (await call('post', '/loans', user, a).send(makeForm())).body.data.application;
    const expectRefused = async (x, branch) => {
      const { status, body } = await act('approve', x, clerk, {}, branch);
      expect([status, body.error?.message]).toEqual([403, expect.stringMatching(/submitted this application/)]);
    };
    let x = await submitAs(clerk);
    await expectRefused(x);
    await expectRefused(x, a);
    x = await step('approve', x, manager);
    await expectRefused(x); // not the final approval either
    expect((await step('approve', x, reviewer)).status).toBe('approved');

    const own = await step('approve', await submitAs(admin), admin);
    expect(own).toMatchObject({ status: 'approved', branchApprovedBy: { name: 'admin' }, approvedBy: { name: 'admin' }, branchApprovedOnBehalf: true });
  });

  test('downloads give complete records, one or all, within the branch', async () => {
    const x = await submit();
    const y = await complete({ amountApplied: 300000 }, '2026-03-31');
    const get = async (query, user) => call('get', `/loans/export${query}`, user);
    const all = (await get('', reviewer)).body.data.records;
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ bank: { accountName: 'Ada Obi' }, guarantor: { fullName: 'Bola Ade' }, branch: { name: 'A' } });
    expect(all[0].history || all[0].original).toBeUndefined();
    expect((await get('?status=pending', officer)).body.data.records.map((r) => r.reference)).toEqual([x.reference]);
    expect((await get('?month=2026-03', officer)).body.data.records.map((r) => r.reference)).toEqual([y.reference]);
    expect((await get('?month=2026-02', officer)).body.data.records).toEqual([]);
    expect((await get(`?id=${y._id}`, officer)).body.data.records[0].history).toHaveLength(4);
    expect((await get(`?id=${y._id}`, outsider)).status).toBe(404);
    expect((await get(`?branchId=${a._id}`, outsider)).body.data.records).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await AuditLog.countDocuments({ action: 'EXPORT', userId: reviewer._id })).toBe(1);
  });

  test('loans waiting under the old flow are opened to head office', async () => {
    const x = await submit();
    await LoanApplication.collection.updateOne({ reference: x.reference }, { $set: { status: 'awaiting_branch' } });
    await runStartupMigrations();
    await runStartupMigrations();
    const now = (await call('get', `/loans/${x._id}`, reviewer)).body.data.application;
    expect(now).toMatchObject({ status: 'pending', actions: ['edit', 'approve', 'reject'] });
    await step('approve', now, reviewer);
  });

  test('two people acting at once: only the first succeeds', async () => {
    let x = await submit();
    x = await step('approve', x, manager);
    const results = await Promise.all([act('approve', x, reviewer), act('reject', x, admin, { reason: 'No good' })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await LoanApplication.findById(x._id)).history).toHaveLength(3);
    const refs = await Promise.all(Array.from({ length: 5 }, () => submit()));
    expect(new Set(refs.map((r) => r.reference)).size).toBe(5);
  });

  test('branches are separated and access follows permissions', async () => {
    const x = await submit();
    expect((await call('get', `/loans/${x._id}`, outsider)).status).toBe(403);
    expect((await act('approve', x, outsider)).status).toBe(403);
    expect((await call('get', `/loans?branchId=${a._id}`, outsider)).body.data.total).toBe(0);
    expect((await call('get', '/loans?search=(mama)', helper)).body.data.total).toBe(1);
    const listed = (await call('get', '/loans?status=pending', helper)).body.data.applications[0];
    expect(listed).toMatchObject({ reference: x.reference });
    expect(listed.bank || listed.guarantor || listed.original).toBeUndefined();
    const none = await account('none', 'BR', { branch: a._id, permissions: [] });
    expect((await call('get', '/loans', none)).status).toBe(403);
    const viewer = await account('viewer', 'BR', { branch: a._id, permissions: ['loans:view'] });
    expect((await call('get', '/loans', viewer)).status).toBe(200);
    expect((await call('post', '/loans', viewer).send(makeForm())).status).toBe(403);
    expect((await act('approve', x, viewer)).status).toBe(403);
    expect((await call('post', '/loans', admin).send(makeForm())).status).toBe(403);
    expect((await call('post', '/loans', admin, b).send(makeForm())).status).toBe(201);
    const stats = (await call('get', '/loans/stats', admin)).body.data;
    expect(stats.totals.pending).toBe(2);
    expect(stats.branches.map((s) => s.pending)).toEqual([1, 1]);
    expect((await call('get', '/loans/stats', officer)).body.data.branches).toHaveLength(1);
    expect((await call('delete', `/branches/${a._id}`, admin)).status).toBe(400);
  });

  test('monthly totals use the disbursement date and successful loans only', async () => {
    for (const amountApplied of [500000, 300000, 700000, 500000, 1000000]) await complete({ amountApplied }, '2026-01-31');
    await complete({ amountApplied: 40000 }, '2026-02-01');
    await submit({ amountApplied: 999 });
    const jan = (await call('get', '/loans/monthly?month=2026-01', admin)).body.data;
    expect(jan).toMatchObject({ count: 5, amount: 3000000, net: 2582498.5 });
    expect(jan.branches.map((r) => [r.branchName, r.amount])).toEqual([['A', 3000000], ['B', 0]]);
    expect((await call('get', '/loans/monthly?month=2026-02', officer)).body.data).toMatchObject({ amount: 40000, net: 0 });
    expect((await call('get', '/loans/monthly?month=2026-01', outsider)).body.data.amount).toBe(0);

    let x = await submit();
    x = await step('approve', x, manager);
    x = await step('approve', x, reviewer);
    expect((await act('disburse', x, admin, { disbursementDate: '2020-01-01' })).status).toBe(400);
    expect((await act('disburse', x, admin, { disbursementDate: '2999-01-01' })).status).toBe(400);
  });

  test('the disbursement roll lists successful loans and leaves the old roll alone', async () => {
    const one = await complete({ amountApplied: 500000 }, '2026-03-02');
    const two = await complete({ amountApplied: 300000 }, '2026-03-31');
    await complete({ amountApplied: 70000 }, '2025-04-30');
    await complete({ amountApplied: 90000 }, '2025-03-31');
    await submit();
    const get = async (path, user) => (await call('get', path, user)).body.data;
    const roll = await get('/loans/disbursements?month=2026-03', admin);
    expect(roll.disbursements.map((d) => d.reference)).toEqual([two.reference, one.reference]);
    expect(roll.disbursements[0]).toMatchObject({ disbursementDate: '2026-03-31', branch: { name: 'A' }, disbursedBy: { name: 'admin' } });
    expect(roll.disbursements[0].bank).toBeUndefined();
    expect((await get(`/loans/disbursements?month=2026-03&search=${one.reference}`, officer)).total).toBe(1);
    expect((await get(`/loans/disbursements?month=2026-03&branchId=${b._id}`, admin)).total).toBe(0);
    expect((await get(`/loans/disbursements?month=2026-03&branchId=${a._id}`, outsider)).total).toBe(0);
    const { months } = await get('/loans/disbursements/trend?month=2026-03', officer);
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ month: '2025-04', count: 1, amount: 70000 });
    expect(months[11]).toEqual({ month: '2026-03', count: 2, amount: 800000 });
    expect((await get('/loans/disbursements/trend?month=2026-03', outsider)).months.every((m) => m.amount === 0)).toBe(true);
    const none = await account('none', 'BR', { branch: a._id, permissions: [] });
    expect((await call('get', '/loans/disbursements', none)).status).toBe(403);
    expect(await DisbursementRoll.countDocuments()).toBe(0);
  });

  test('the right people are notified at each stage', async () => {
    const inbox = async (user) => (await call('get', '/notifications', user)).body.data;
    let x = await submit();
    expect((await inbox(manager)).notifications[0]).toMatchObject({ title: 'New loan application awaiting approval', link: `/app/loans/${x._id}` });
    for (const user of [reviewer, admin]) expect((await inbox(user)).unread).toBe(1);
    for (const user of [officer, outsider]) expect((await inbox(user)).unread).toBe(0);
    x = await step('approve', x, manager);
    expect((await inbox(officer)).unread).toBe(1);
    for (const user of [reviewer, admin]) expect((await inbox(user)).unread).toBe(2);
    expect((await inbox(helper)).unread).toBe(0);
    await step('reject', x, reviewer, { reason: 'Blurry photo' });
    const box = await inbox(officer);
    expect(box.unread).toBe(2);
    expect(box.notifications[0].message).toMatch(/Reason: Blurry photo/);
    await call('post', '/notifications/read', manager).send({ id: box.notifications[0]._id });
    expect((await inbox(officer)).unread).toBe(2);
    await call('post', '/notifications/read', officer).send({ id: box.notifications[0]._id });
    expect((await inbox(officer)).unread).toBe(1);
    await call('post', '/notifications/read', officer).send({});
    expect((await inbox(officer)).unread).toBe(0);
  });
});
