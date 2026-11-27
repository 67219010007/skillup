// Use the same origin as the React site. Vite forwards /api requests to the
// backend on the host machine, so other devices never call their own localhost.
const API = import.meta.env.VITE_API_URL || "/api";

// Admin and user sessions are kept separately so logging into one never affects the other.
export const USER_TOKEN_KEY = "userToken";
export const USER_LOGOUT_EVENT = "skillup:user-logout";

function readToken(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export async function request(path, options = {}) {
  const isAdmin = path.startsWith("/admin");
  const token = readToken(isAdmin ? "adminToken" : USER_TOKEN_KEY);
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  // An expired or invalid user session sends the user back to the login page.
  if (response.status === 401 && !isAdmin && !path.startsWith("/auth/login") && !path.startsWith("/auth/register")) {
    try { localStorage.removeItem(USER_TOKEN_KEY); } catch {}
    window.dispatchEvent(new Event(USER_LOGOUT_EVENT));
  }
  if (!response.ok) throw new Error(data.error || `เกิดข้อผิดพลาด (${response.status}) กรุณาลองใหม่`);
  return data;
}
