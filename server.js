import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import pkg from "pg";
const { Pool } = pkg;
import os from "os";
import { body, validationResult } from "express-validator";
import { RateLimiterMemory } from "rate-limiter-flexible";
import { AIService } from "./utils/aiService.js";

dotenv.config();

const app = express();
app.use(helmet());
const corsOptions = {
  origin: function (origin, callback) {
    const allowedOrigins = process.env.NODE_ENV === 'production'
      ? ['https://your-production-domain.com'] // Replace with actual production domain
      : ["http://localhost:3000", "http://localhost:19006", "exp://*", "*"];

    if (!origin || allowedOrigins.indexOf(origin) !== -1) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
};
app.use(cors(corsOptions));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Rate limiter for auth endpoints
const authRateLimiter = new RateLimiterMemory({
  keyPrefix: "auth",
  points: 5, // Number of requests
  duration: 60, // Per 60 seconds
});

// Rate limiter for general API
const generalRateLimiter = new RateLimiterMemory({
  keyPrefix: "general",
  points: 100,
  duration: 60,
});

// Middleware to apply rate limiting
const rateLimitMiddleware = (limiter) => async (req, res, next) => {
  try {
    await limiter.consume(req.ip);
    next();
  } catch (rejRes) {
    res.status(429).json({ message: "Too many requests, please try again later." });
  }
};

// Error handling middleware
const errorHandler = (err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ message: "Internal server error" });
};

const PORT = Number(process.env.PORT || 5001);

// Get LAN IP address
function getLanIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

const LAN_IP = getLanIP();

// PostgreSQL database connection
const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'unionapp',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('connect', () => {
  console.log("✅ PostgreSQL database connected successfully.");
});

pool.on('error', (err) => {
  console.error("❌ PostgreSQL database connection error:", err.message);
  process.exit(1);
});

// Helper to sign a JWT token
function signToken(user) {
  const payload = { id: user.id, email: user.email, role: user.role };
  return jwt.sign(payload, process.env.JWT_SECRET || "unionapp-secret", { expiresIn: "1d" });
}

// JWT Authentication Middleware
function auth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized: No token provided" });
  }
  const token = authHeader.split(" ")[1];
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || "unionapp-secret");
    next();
  } catch (e) {
    return res.status(401).json({ message: "Unauthorized: Invalid token" });
  }
}

// POST /api/register
app.post("/api/register", rateLimitMiddleware(authRateLimiter), [
  body('name').trim().isLength({ min: 1 }).withMessage('Name is required'),
  body('email').isEmail().normalizeEmail().withMessage('Valid email is required'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: "Validation failed", errors: errors.array() });
  }

  try {
    const { name, email, password, role = "customer" } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await pool.query(
      "INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, $4) RETURNING id",
      [name, email, hashedPassword, role]
    );
    res.status(201).json({ message: "User registered successfully", userId: result.rows[0].id });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ message: "Email already exists" });
    }
    console.error("Register error:", e);
    res.status(500).json({ message: "Server error during registration" });
  }
});

// POST /api/login
app.post("/api/login", rateLimitMiddleware(authRateLimiter), [
  body('email').isEmail().normalizeEmail().withMessage('Valid email is required'),
  body('password').isLength({ min: 1 }).withMessage('Password is required'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: "Validation failed", errors: errors.array() });
  }

  try {
    const { email, password } = req.body;
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (result.rows.length === 0) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    const user = result.rows[0];
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    const token = signToken(user);
    res.json({
      message: "Login successful",
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role }
    });
  } catch (e) {
    console.error("Login error:", e);
    res.status(500).json({ message: "Server error during login" });
  }
});

// GET /api/posts
app.get("/api/posts", rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    const query = `
      SELECT
        p.id, p.title, p.description, p.image, p.price, p.category, p.created_at,
        u.name as author, u.email as author_email,
        (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) as comment_count
      FROM posts p
      JOIN users u ON p.user_id = u.id
      ORDER BY p.created_at DESC;
    `;
    const result = await pool.query(query);
    res.json(result.rows);
  } catch (e) {
    console.error("Get posts error:", e);
    res.status(500).json({ message: "Server error fetching posts" });
  }
});

// POST /api/posts (Authenticated)
app.post("/api/posts", auth, async (req, res) => {
  try {
    const { title, description, image, price, category } = req.body;
    if (!title) {
      return res.status(400).json({ message: "Title is required" });
    }
    const result = await pool.query(
      "INSERT INTO posts (title, description, image, price, category, user_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
      [title, description, image, price, category, req.user.id]
    );
    res.status(201).json({ message: "Post created", postId: result.rows[0].id });
  } catch (e) {
    console.error("Create post error:", e);
    res.status(500).json({ message: "Server error creating post" });
  }
});

// GET /api/posts/:id/comments
app.get("/api/posts/:id/comments", rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    const { id } = req.params;
    const query = `
      SELECT c.id, c.content, c.created_at, u.name as author
      FROM comments c
      JOIN users u ON c.user_id = u.id
      WHERE c.post_id = $1
      ORDER BY c.created_at ASC;
    `;
    const result = await pool.query(query, [id]);
    res.json(result.rows);
  } catch (e) {
    console.error("Get comments error:", e);
    res.status(500).json({ message: "Server error fetching comments" });
  }
});

// POST /api/posts/:id/comments (Authenticated)
app.post("/api/posts/:id/comments", auth, rateLimitMiddleware(generalRateLimiter), [
  body('content').trim().isLength({ min: 1, max: 1000 }).withMessage('Comment content is required and must be less than 1000 characters'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: "Validation failed", errors: errors.array() });
  }

  try {
    const { id } = req.params;
    const { content } = req.body;
    const result = await pool.query(
      "INSERT INTO comments (post_id, user_id, content) VALUES ($1, $2, $3) RETURNING id",
      [id, req.user.id, content]
    );
    res.status(201).json({ message: "Comment added", commentId: result.rows[0].id });
  } catch (e) {
    console.error("Create comment error:", e);
    res.status(500).json({ message: "Server error creating comment" });
  }
});

// DELETE /api/posts/:id/comments/:commentId (Authenticated)
app.delete("/api/posts/:id/comments/:commentId", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    const { id, commentId } = req.params;
    // Check if comment exists and belongs to user
    const result = await pool.query(
      "SELECT id FROM comments WHERE id = $1 AND post_id = $2 AND user_id = $3",
      [commentId, id, req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Comment not found or not authorized to delete" });
    }
    await pool.query("DELETE FROM comments WHERE id = $1", [commentId]);
    res.json({ message: "Comment deleted successfully" });
  } catch (e) {
    console.error("Delete comment error:", e);
    res.status(500).json({ message: "Server error deleting comment" });
  }
});

// GET /api/vendors
app.get("/api/vendors", rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    const { lat, lng, radiusKm } = req.query;
    let query = "SELECT * FROM vendors";
    let params = [];

    if (lat && lng && radiusKm) {
      // Approximate distance filtering: ~111.32 km per degree
      const radiusDegrees = parseFloat(radiusKm) / 111.32;
      query += " WHERE POW(lat - $1, 2) + POW(lng - $2, 2) < $3 ORDER BY (POW(lat - $4, 2) + POW(lng - $5, 2)) ASC LIMIT 50";
      params = [lat, lng, radiusDegrees ** 2, lat, lng];
    } else if (lat && lng) {
      query += " ORDER BY (POW(lat - $1, 2) + POW(lng - $2, 2)) ASC LIMIT 20";
      params = [lat, lng];
    }

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (e) {
    console.error("Get vendors error:", e);
    res.status(500).json({ message: "Server error fetching vendors" });
  }
});

// GET /api/ceo/analytics (Authenticated - CEO only)
app.get("/api/ceo/analytics", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const userStats = await pool.query("SELECT COUNT(*) as total_users FROM users");
    const vendorStats = await pool.query("SELECT COUNT(*) as total_vendors FROM vendors");
    const postStats = await pool.query("SELECT COUNT(*) as total_posts FROM posts");
    const orderStats = await pool.query("SELECT COUNT(*) as total_orders FROM contracts");

    const postsLast24h = await pool.query("SELECT COUNT(*) as posts_last_24h FROM posts WHERE created_at >= NOW() - INTERVAL '1 DAY'");

    const revenueStats = await pool.query(`
      SELECT COALESCE(SUM(price), 0) as revenue_today
      FROM contracts
      WHERE DATE(created_at) = CURRENT_DATE
    `);

    const topCities = await pool.query(`
      SELECT city, COUNT(*) as count
      FROM vendors
      GROUP BY city
      ORDER BY count DESC
      LIMIT 5
    `);

    res.json({
      totals: {
        users: userStats.rows[0].total_users,
        vendors: vendorStats.rows[0].total_vendors,
        posts: postStats.rows[0].total_posts,
        orders: orderStats.rows[0].total_orders
      },
      postsLast24h: postsLast24h.rows[0].posts_last_24h,
      revenueToday: revenueStats.rows[0].revenue_today,
      topCities: topCities.rows
    });
  } catch (e) {
    console.error("CEO analytics error:", e);
    res.status(500).json({ message: "Server error fetching analytics" });
  }
});

// Admin endpoints for CEO management

// GET /api/admin/users (CEO only)
app.get("/api/admin/users", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const users = await pool.query(`
      SELECT id, name, email, role, created_at,
             (SELECT COUNT(*) FROM posts WHERE user_id = users.id) as post_count
      FROM users
      ORDER BY created_at DESC
    `);

    res.json(users.rows);
  } catch (e) {
    console.error("Admin users error:", e);
    res.status(500).json({ message: "Server error fetching users" });
  }
});

// PUT /api/admin/users/:id/role (CEO only)
app.put("/api/admin/users/:id/role", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const { id } = req.params;
    const { role } = req.body;

    if (!['customer', 'vendor', 'ceo'].includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    await pool.query("UPDATE users SET role = $1 WHERE id = $2", [role, id]);
    res.json({ message: "User role updated successfully" });
  } catch (e) {
    console.error("Update user role error:", e);
    res.status(500).json({ message: "Server error updating user role" });
  }
});

// DELETE /api/admin/users/:id (CEO only)
app.delete("/api/admin/users/:id", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const { id } = req.params;

    // Check if user exists
    const users = await pool.query("SELECT id FROM users WHERE id = $1", [id]);
    if (users.rows.length === 0) {
      return res.status(404).json({ message: "User not found" });
    }

    await pool.query("DELETE FROM users WHERE id = $1", [id]);
    res.json({ message: "User deleted successfully" });
  } catch (e) {
    console.error("Delete user error:", e);
    res.status(500).json({ message: "Server error deleting user" });
  }
});

// GET /api/admin/vendors (CEO only)
app.get("/api/admin/vendors", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const vendors = await pool.query(`
      SELECT v.*, u.name as owner_name, u.email as owner_email,
             (SELECT COUNT(*) FROM products WHERE vendor_id = v.id) as product_count
      FROM vendors v
      LEFT JOIN users u ON v.user_id = u.id
      ORDER BY v.created_at DESC
    `);

    res.json(vendors.rows);
  } catch (e) {
    console.error("Admin vendors error:", e);
    res.status(500).json({ message: "Server error fetching vendors" });
  }
});

// PUT /api/admin/vendors/:id/verify (CEO only)
app.put("/api/admin/vendors/:id/verify", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const { id } = req.params;
    const { verified } = req.body;

    await pool.query("UPDATE vendors SET verified = $1 WHERE id = $2", [verified ? 1 : 0, id]);
    res.json({ message: "Vendor verification updated successfully" });
  } catch (e) {
    console.error("Update vendor verification error:", e);
    res.status(500).json({ message: "Server error updating vendor verification" });
  }
});

// GET /api/admin/posts (CEO only)
app.get("/api/admin/posts", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const posts = await pool.query(`
      SELECT p.*, u.name as author_name, u.email as author_email,
             (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comment_count
      FROM posts p
      JOIN users u ON p.user_id = u.id
      ORDER BY p.created_at DESC
    `);

    res.json(posts.rows);
  } catch (e) {
    console.error("Admin posts error:", e);
    res.status(500).json({ message: "Server error fetching posts" });
  }
});

// DELETE /api/admin/posts/:id (CEO only)
app.delete("/api/admin/posts/:id", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const { id } = req.params;

    // Check if post exists
    const posts = await pool.query("SELECT id FROM posts WHERE id = $1", [id]);
    if (posts.rows.length === 0) {
      return res.status(404).json({ message: "Post not found" });
    }

    await pool.query("DELETE FROM posts WHERE id = $1", [id]);
    res.json({ message: "Post deleted successfully" });
  } catch (e) {
    console.error("Delete post error:", e);
    res.status(500).json({ message: "Server error deleting post" });
  }
});

// GET /api/admin/contracts (CEO only)
app.get("/api/admin/contracts", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const contracts = await pool.query(`
      SELECT c.*, cu.name as customer_name, ve.name as vendor_name
      FROM contracts c
      JOIN users cu ON c.customer_id = cu.id
      JOIN vendors ve ON c.vendor_id = ve.id
      ORDER BY c.created_at DESC
    `);

    res.json(contracts.rows);
  } catch (e) {
    console.error("Admin contracts error:", e);
    res.status(500).json({ message: "Server error fetching contracts" });
  }
});

// PUT /api/admin/contracts/:id/status (CEO only)
app.put("/api/admin/contracts/:id/status", auth, rateLimitMiddleware(generalRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    const { id } = req.params;
    const { status } = req.body;

    if (!['pending', 'active', 'completed', 'cancelled'].includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    await pool.query("UPDATE contracts SET status = $1 WHERE id = $2", [status, id]);
    res.json({ message: "Contract status updated successfully" });
  } catch (e) {
    console.error("Update contract status error:", e);
    res.status(500).json({ message: "Server error updating contract status" });
  }
});

// AI Endpoints

// Rate limiter for AI endpoints
const aiRateLimiter = new RateLimiterMemory({
  keyPrefix: "ai",
  points: 10, // Number of requests
  duration: 60, // Per 60 seconds
});

// POST /api/ai/generate-post (Authenticated)
app.post("/api/ai/generate-post", auth, rateLimitMiddleware(aiRateLimiter), [
  body('prompt').trim().isLength({ min: 1, max: 500 }).withMessage('Prompt is required and must be less than 500 characters'),
  body('category').optional().trim().isLength({ max: 100 }).withMessage('Category must be less than 100 characters'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: "Validation failed", errors: errors.array() });
  }

  try {
    const { prompt, category } = req.body;
    const generatedContent = await AIService.generatePostContent(prompt, category);

    res.json({
      message: "Content generated successfully",
      content: generatedContent,
      prompt: prompt,
      category: category
    });
  } catch (e) {
    console.error("AI Generate Post error:", e);
    res.status(500).json({ message: "Server error generating content" });
  }
});

// POST /api/ai/chat (Authenticated)
app.post("/api/ai/chat", auth, rateLimitMiddleware(aiRateLimiter), [
  body('message').trim().isLength({ min: 1, max: 1000 }).withMessage('Message is required and must be less than 1000 characters'),
  body('sessionId').optional().isUUID().withMessage('Session ID must be a valid UUID'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: "Validation failed", errors: errors.array() });
  }

  try {
    const { message, sessionId } = req.body;

    // Get conversation history if sessionId provided
    let conversationHistory = [];
    if (sessionId) {
      const historyResult = await pool.query(
        "SELECT role, content FROM chat_history WHERE session_id = $1 AND user_id = $2 ORDER BY created_at ASC LIMIT 20",
        [sessionId, req.user.id]
      );
      conversationHistory = historyResult.rows;
    }

    const aiResponse = await AIService.chatWithUser(message, conversationHistory);

    // Store conversation in database
    const newSessionId = sessionId || require('crypto').randomUUID();
    await pool.query(
      "INSERT INTO chat_history (user_id, session_id, role, content) VALUES ($1, $2, $3, $4), ($1, $2, $5, $6)",
      [req.user.id, newSessionId, 'user', message, 'assistant', aiResponse]
    );

    res.json({
      message: "Chat response generated",
      response: aiResponse,
      sessionId: newSessionId
    });
  } catch (e) {
    console.error("AI Chat error:", e);
    res.status(500).json({ message: "Server error processing chat" });
  }
});

// POST /api/ai/moderate
app.post("/api/ai/moderate", rateLimitMiddleware(aiRateLimiter), [
  body('content').trim().isLength({ min: 1, max: 5000 }).withMessage('Content is required and must be less than 5000 characters'),
  body('contentType').isIn(['post', 'comment']).withMessage('Content type must be post or comment'),
  body('contentId').isInt().withMessage('Content ID must be an integer'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: "Validation failed", errors: errors.array() });
  }

  try {
    const { content, contentType, contentId } = req.body;
    const moderationResult = await AIService.moderateContent(content, contentType);

    // Log moderation result
    await pool.query(
      "INSERT INTO moderation_logs (content_type, content_id, content, approved, reason) VALUES ($1, $2, $3, $4, $5)",
      [contentType, contentId, content, moderationResult.approved, moderationResult.reason || null]
    );

    res.json({
      message: "Content moderated",
      approved: moderationResult.approved,
      reason: moderationResult.reason
    });
  } catch (e) {
    console.error("AI Moderate error:", e);
    res.status(500).json({ message: "Server error moderating content" });
  }
});

// GET /api/ai/analytics-insights (CEO only)
app.get("/api/ai/analytics-insights", auth, rateLimitMiddleware(aiRateLimiter), async (req, res) => {
  try {
    if (req.user.role !== 'ceo') {
      return res.status(403).json({ message: "Access denied" });
    }

    // Get analytics data
    const userStats = await pool.query("SELECT COUNT(*) as total_users FROM users");
    const vendorStats = await pool.query("SELECT COUNT(*) as total_vendors FROM vendors");
    const postStats = await pool.query("SELECT COUNT(*) as total_posts FROM posts");
    const orderStats = await pool.query("SELECT COUNT(*) as total_orders FROM contracts");

    const postsLast24h = await pool.query("SELECT COUNT(*) as posts_last_24h FROM posts WHERE created_at >= NOW() - INTERVAL '1 DAY'");

    const revenueStats = await pool.query(`
      SELECT COALESCE(SUM(price), 0) as revenue_today
      FROM contracts
      WHERE DATE(created_at) = CURRENT_DATE
    `);

    const topCities = await pool.query(`
      SELECT city, COUNT(*) as count
      FROM vendors
      GROUP BY city
      ORDER BY count DESC
      LIMIT 5
    `);

    const analyticsData = {
      totals: {
        users: userStats.rows[0].total_users,
        vendors: vendorStats.rows[0].total_vendors,
        posts: postStats.rows[0].total_posts,
        orders: orderStats.rows[0].total_orders
      },
      postsLast24h: postsLast24h.rows[0].posts_last_24h,
      revenueToday: revenueStats.rows[0].revenue_today,
      topCities: topCities.rows
    };

    const insights = await AIService.generateAnalyticsInsights(analyticsData);

    // Log AI analytics generation
    await pool.query(
      "INSERT INTO ai_analytics_logs (insight_type, data, insights) VALUES ($1, $2, $3)",
      ['weekly_summary', JSON.stringify(analyticsData), JSON.stringify(insights)]
    );

    res.json({
      message: "AI insights generated",
      insights: insights,
      data: analyticsData
    });
  } catch (e) {
    console.error("AI Analytics Insights error:", e);
    res.status(500).json({ message: "Server error generating insights" });
  }
});
// GET /api/profile (Authenticated)
app.get("/api/profile", auth, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, name, email, role, created_at FROM users WHERE id = $1",
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({ user: result.rows[0] });
  } catch (e) {
    console.error("Get profile error:", e);
    res.status(500).json({ message: "Server error fetching profile" });
  }
});

// PUT /api/profile (Authenticated)
app.put("/api/profile", auth, async (req, res) => {
  try {
    const { name, email } = req.body;
    if (!name || !email) {
      return res.status(400).json({ message: "Name and email are required" });
    }

    await pool.query(
      "UPDATE users SET name = $1, email = $2 WHERE id = $3",
      [name, email, req.user.id]
    );

    res.json({ message: "Profile updated successfully" });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ message: "Email already exists" });
    }
    console.error("Update profile error:", e);
    res.status(500).json({ message: "Server error updating profile" });
  }
});

// Health check
app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({
      ok: true,
      time: new Date().toISOString(),
      db: "connected",
      lan_ip: LAN_IP,
      port: PORT
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
      lan_ip: LAN_IP,
      port: PORT
    });
  }
});

// Use error handling middleware
app.use(errorHandler);

// Start server on all interfaces (0.0.0.0)
app.listen(PORT, "0.0.0.0", async () => {
  try {
    await pool.query("SELECT 1");
    console.log("✅ Database connected successfully.");
  } catch (error) {
    console.error("❌ Database connection failed:", error.message);
  }

  console.log(`✅ Backend running on:`);
  console.log(`   Local: http://127.0.0.1:${PORT}`);
  console.log(`   LAN:   http://${LAN_IP}:${PORT}`);
  console.log(`   API:   http://${LAN_IP}:${PORT}/api`);
  console.log(`   Health: http://${LAN_IP}:${PORT}/health`);
});
