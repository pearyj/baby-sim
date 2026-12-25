// The one place that decides which Ark models run. The daily health check reads
// the same values, so it always tests what players actually use.
export const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
export const arkApiKey = () => process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY || '';
export const storyModel = () => process.env.VOLCENGINE_CHAT_MODEL || 'doubao-seed-character-260628';
export const fallbackStoryModel = () => process.env.VOLCENGINE_FALLBACK_MODEL || 'doubao-seed-2-1-lite-260915';
export const premiumStoryModel = () => process.env.VOLCENGINE_PREMIUM_MODEL || 'doubao-seed-2-1-pro-260915';
export const imageModel = () => process.env.VOLCENGINE_IMAGE_MODEL || 'doubao-seedream-5-0-flash-260915';
