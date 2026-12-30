import Notification from '../models/Notification.js';
import User from '../models/User.js';
import logger from '../utils/logger.js';
import { resolvePermissions } from '../utils/permissions.js';

const LIST_SIZE = 20;

class InAppNotificationService {
  /**
   * Notify the active users who hold a permission: `branchPermission` for users of the branch,
   * `hoPermission` for Head Office. The person who acted is left out.
   * A failure here must never undo the action itself.
   */
  static async send({ branch, branchPermission, hoPermission, actorId, title, message, link }) {
    try {
      const groups = [];
      if (branchPermission) groups.push({ role: 'BR', $or: [{ branch }, { branches: branch }] });
      if (hoPermission) groups.push({ role: { $in: ['HO', 'admin'] } });
      if (!groups.length) return;
      const users = await User.find({ isActive: true, _id: { $ne: actorId }, $or: groups }).select('role permissions').lean();
      const recipients = users.filter((user) =>
        resolvePermissions(user.role, user.permissions).includes(user.role === 'BR' ? branchPermission : hoPermission));
      if (recipients.length) {
        await Notification.insertMany(recipients.map((user) => ({ user: user._id, title, message, link, branch })));
      }
    } catch (error) {
      logger.error(`In-app notification failed: ${error.message}`);
    }
  }

  static async list(req) {
    const [notifications, unread] = await Promise.all([
      Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(LIST_SIZE).lean(),
      Notification.countDocuments({ user: req.user.id, readAt: null })
    ]);
    return { notifications, unread };
  }

  // Marks one notification as read, or all of them when no id is given.
  static async markRead(req) {
    const query = { user: req.user.id, readAt: null };
    if (req.body?.id) query._id = req.body.id;
    await Notification.updateMany(query, { $set: { readAt: new Date() } });
  }
}

export default InAppNotificationService;
