// Nominatim lookup for a club's map pin. A street that OSM can't match (or a
// wrong region) must not leave the club off the map, so fall back to the city.
async function lookup(fields) {
  const params = new URLSearchParams({ format: "json", limit: "1" });
  for (const [key, value] of Object.entries(fields)) if (value) params.set(key, value);
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { "User-Agent": "CubingClubs/1.0 (cubingclubs.net)" }
  });
  const data = await res.json();
  if (!data.length) return null;
  return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
}

export async function geocode(body) {
  const street = [body.address, body.address_line2].filter(Boolean).join(", ");
  const attempts = [
    { street, city: body.city, state: body.state, postalcode: body.postal_code, country: body.country },
    { city: body.city, state: body.state, country: body.country },
    { city: body.city, country: body.country },
  ];
  const seen = new Set();
  for (const all of attempts) {
    const fields = Object.fromEntries(Object.entries(all).filter(([, v]) => v));
    const key = JSON.stringify(fields);
    if (seen.has(key) || !(fields.street || fields.city || fields.postalcode)) continue;
    seen.add(key);
    try {
      const hit = await lookup(fields);
      if (hit) return hit;
    } catch { return null; }
  }
  return null;
}
