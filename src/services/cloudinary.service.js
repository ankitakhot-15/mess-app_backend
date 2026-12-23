const cloudinary = require('../config/cloudinary');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

const requireCloudinary = () => {
  if (!env.cloudinary.cloudName || !env.cloudinary.apiKey || !env.cloudinary.apiSecret) {
    throw new ApiError(503, 'Cloudinary credentials are not configured');
  }
};

exports.uploadImage = (file, folder) => {
  if (!file) throw new ApiError(400, 'Image file is required');
  requireCloudinary();
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(
      { folder: `mess-app/${folder}`, resource_type: 'image', transformation: [{ width: 1200, crop: 'limit', quality: 'auto' }] },
      (err, r) => (err ? reject(new ApiError(502, 'Image upload failed')) : resolve({ url: r.secure_url, publicId: r.public_id }))
    ).end(file.buffer);
  });
};

exports.deleteImage = (publicId) => {
  if (!publicId) return null;
  requireCloudinary();
  return cloudinary.uploader.destroy(publicId).catch(() => null);
};
