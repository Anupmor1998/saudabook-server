const prisma = require("../config/prisma");
const asyncHandler = require("../utils/asyncHandler");

const getHealth = asyncHandler(async (req, res) => {
  // Skip DB query by default so uptime monitors keep Node warm without waking Neon Postgres
  if (req.query.db === "1" || req.query.db === "true") {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ status: "ok", db: "connected" });
  }
  return res.json({ status: "ok" });
});

module.exports = {
  getHealth,
};
