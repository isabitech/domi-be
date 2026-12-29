/**
 * Make an existing account the Head Office Admin.
 * Dry run:  node src/scripts/promoteAdmin.js --email=someone@example.com
 * Apply:    node src/scripts/promoteAdmin.js --email=someone@example.com --apply
 */
import '../config/index.js';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import User from '../models/User.js';

const email = process.argv.find((a) => a.startsWith('--email='))?.slice(8).trim().toLowerCase();
const apply = process.argv.includes('--apply');

if (!email) {
  console.error('Usage: node src/scripts/promoteAdmin.js --email=<account email> [--apply]');
  process.exit(1);
}

await connectDB();
const user = await User.findOne({ email });
if (!user) {
  console.error('No account found with that email. Nothing changed.');
  process.exitCode = 1;
} else {
  const admins = await User.countDocuments({ role: 'admin' });
  console.log(`Account: ${user.name} | current role: ${user.role} | active: ${user.isActive} | existing admins: ${admins}`);
  if (apply) {
    await User.updateOne({ _id: user._id }, { $set: { role: 'admin' }, $unset: { permissions: 1 } });
    console.log('Done: this account is now the Head Office Admin.');
  } else {
    console.log('Dry run: would set role to admin. Add --apply to make the change.');
  }
}
await mongoose.disconnect();
