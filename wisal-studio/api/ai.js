// نقطة Vercel: /api/ai — الـ handler الحقيقي في ai/handler.js.
import { createHandler } from '../ai/handler.js';

export default createHandler({ env: process.env });
