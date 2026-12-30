import LoanApplication from '../models/LoanApplication.js';

/**
 * Loans submitted before the Branch Manager and Head Office reviewed at the same time are still
 * "awaiting_branch". They become "pending", which both can act on. Safe to run at every start.
 */
export async function runStartupMigrations() {
  const { modifiedCount } = await LoanApplication.collection.updateMany(
    { status: 'awaiting_branch' },
    { $set: { status: 'pending' }, $inc: { __v: 1 } }
  );
  if (modifiedCount) console.log(`Loan applications opened to Head Office review: ${modifiedCount}`);
}
