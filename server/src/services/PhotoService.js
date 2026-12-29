import Photo from '../models/Photo.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';

const MAX_BYTES = 500 * 1024;
const SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
};

class PhotoService {
  // Accepts a data URL (the browser compresses the picture first) and returns the photo id.
  static async save(dataUrl, userId) {
    const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl || '');
    if (!match) throw new ValidationError('Photograph must be a JPEG or PNG image');
    const data = Buffer.from(match[2], 'base64');
    if (data.length > MAX_BYTES) throw new ValidationError('Photograph is too large');
    if (!SIGNATURES[match[1]](data)) throw new ValidationError('Photograph is not a valid image');
    const photo = await Photo.create({ data, contentType: match[1], uploadedBy: userId });
    return photo._id;
  }

  static async remove(id) {
    if (id) await Photo.deleteOne({ _id: id });
  }

  // The caller must already have checked access to the record that owns the photo.
  static async send(res, id) {
    const photo = id && await Photo.findById(id);
    if (!photo) throw new NotFoundError('Photograph not found');
    res.set('Content-Type', photo.contentType);
    res.set('Cache-Control', 'private, no-store');
    res.send(photo.data);
  }
}

export default PhotoService;
