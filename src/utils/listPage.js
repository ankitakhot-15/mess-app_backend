const { paginate } = require('./helpers');
const { ok } = require('./response');

// paginates only when ?page= is sent, so older app builds still get the full list
module.exports = (res, rows, { page, limit = 5 }) => {
  if (!page) return ok(res, rows);
  const result = paginate(rows, page, limit);
  return ok(res, result.rows, 'Success', 200, result.meta);
};