import mongoose from 'mongoose';

// Records with a value in `field` disappear from every find, count and aggregate on the model,
// unless the query mentions the field itself.
export function hideWhenSet(schema, field) {
  schema.pre([/^find/, 'countDocuments', 'distinct'], function hide() {
    if (!(field in this.getFilter())) this.where({ [field]: null });
  });
  schema.pre('aggregate', function hide() {
    if (!this.pipeline().some((stage) => stage.$match && field in stage.$match)) this.pipeline().unshift({ $match: { [field]: null } });
  });
}

/**
 * Recycle Bin support. Deleted records keep their data and branch but disappear from every
 * find, count and aggregate on the model. A query that mentions `deletedAt` itself is left
 * alone, which is how the Recycle Bin reads them.
 */
export default function softDelete(schema) {
  schema.add({
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  });
  schema.index({ branch: 1, deletedAt: 1 });

  hideWhenSet(schema, 'deletedAt');

  // updateOne is used so that old records with missing fields can still be deleted and restored.
  schema.statics.moveToBin = function moveToBin(id, userId) {
    return this.updateOne({ _id: id, deletedAt: null }, { $set: { deletedAt: new Date(), deletedBy: userId } });
  };
  schema.statics.restoreFromBin = function restoreFromBin(id, userId) {
    return this.updateOne(
      { _id: id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, updatedBy: userId } }
    );
  };
}
