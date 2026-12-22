// functions/api/privacy-policy.js
// GET /api/privacy-policy — public: returns current privacy policy content

import { json, cors } from "../_lib/auth.js";

export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(
      "SELECT key, value FROM site_settings WHERE key IN ('privacy_policy', 'privacy_policy_updated')"
    ).all();
    const get = k => results.find(r => r.key === k)?.value || "";
    return json({ content: get("privacy_policy"), updated: get("privacy_policy_updated") });
  } catch {
    return json({ content: "" });
  }
}

export async function onRequestOptions() {
  return cors();
}
