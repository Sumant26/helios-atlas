import { handleVercelRequest } from '../apps/api/dist/vercel.bundle.mjs';

export default {
  async fetch(request) {
    return handleVercelRequest(request);
  },
};
