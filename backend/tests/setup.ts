process.env.DATABASE_URL ??= "postgresql://user:password@localhost:5432/memorysaathi";
process.env.JWT_SECRET ??= "test-secret-that-is-long-enough-for-validation";
process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret-that-is-long-enough-for-validation";
process.env.CORS_ORIGIN ??= "http://localhost:5173";
process.env.NODE_ENV = "test";
