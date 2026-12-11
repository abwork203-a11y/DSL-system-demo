const { ApiError } = require('./ApiError');

// The zones a user is assigned to, as an array of numbers (user_zones rows).
// Admins are not limited by zone, so callers skip this for admins.
async function getUserZoneIds(db, userId) {
  const result = await db.query('SELECT zone_id FROM user_zones WHERE user_id = $1', [userId]);
  return result.rows.map((row) => Number(row.zone_id));
}

// Throws unless `zoneId` is one of the signed-in sales rep's own zones.
// Admins always pass. A rep must name a zone: a distributor with no zone
// would be invisible to every rep, including the one who added it.
async function assertZoneAllowed(db, user, zoneId) {
  if (user.role === 'admin') return;

  if (zoneId === undefined || zoneId === null || zoneId === '') {
    throw new ApiError(400, 'Choose one of your assigned zones.');
  }

  const allowed = await getUserZoneIds(db, user.id);
  if (!allowed.includes(Number(zoneId))) {
    throw new ApiError(403, 'You can only use zones assigned to you.');
  }
}

module.exports = { getUserZoneIds, assertZoneAllowed };
