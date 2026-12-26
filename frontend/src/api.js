import axios from 'axios';
import { isPublicPath } from './utils/publicRoutes.js';
import { isSftpSessionExpired } from './utils/sftpSession.js';
import { requestReauth, shouldPromptReauth } from './utils/reauthPrompt.js';
import { isSafeApiPath } from './utils/apiPath.js';

const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
});

// Synchronous, so requests still start in the same tick as the call.
api.interceptors.request.use((config) => {
  if (!isSafeApiPath(config.url)) throw new Error('Invalid request path');
  return config;
}, null, { synchronous: true });

api.interceptors.response.use(
  res => res,
  async err => {
    const data = err.response?.data;
    if (data instanceof Blob && data.type.startsWith('application/json')) {
      try {
        err.response.data = JSON.parse(await data.text());
      } catch {}
    }
    if (err.response?.status === 401 && !isSftpSessionExpired(err) && !isPublicPath(window.location.pathname)) {
      window.location.href = '/login';
    }
    if (shouldPromptReauth(err) && await requestReauth()) {
      return api({ ...err.config, _reauthRetried: true });
    }
    return Promise.reject(err);
  }
);

export default api;
