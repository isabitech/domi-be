import mongoose from 'mongoose';

const KEEP_SECONDS = 90 * 24 * 60 * 60;

// One in-app message for one user.
const notificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  link: { type: String, required: true },
  branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
  readAt: { type: Date, default: null }
}, { timestamps: true });

notificationSchema.index({ user: 1, readAt: 1 });
notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });

export default mongoose.model('Notification', notificationSchema);
