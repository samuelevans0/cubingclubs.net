// functions/_lib/meeting-fields.js
// Shared meeting input limits for the owner and admin meeting endpoints.

export const MEETING_LIMITS = {
  meeting_type: 80, time: 10, end_time: 10,
  location_name: 200, address: 200, address_line2: 200,
  city: 100, state: 100, country: 100, notes: 1000,
};

// Upcoming meetings one club may hold at once (a weekly club books about
// 52 a year). Past meetings do not count.
export const MAX_UPCOMING_MEETINGS = 100;

export function validateMeetingLengths(body) {
  for (const [field, max] of Object.entries(MEETING_LIMITS)) {
    const v = body[field];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string') return `${field} must be text`;
    if (v.length > max) return `${field} exceeds maximum length of ${max} characters`;
  }
  return null;
}
