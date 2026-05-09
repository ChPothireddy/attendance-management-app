// Base URL for the backend server (without /api suffix)
// Used for direct file links like uploads that bypass the axios API client
export const SERVER_BASE_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:5000';
