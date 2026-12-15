import { handleVercelRequest } from '../apps/api/src/vercel.js';

export default {
  async fetch(request: Request): Promise<Response> {
    return handleVercelRequest(request);
  },
};
